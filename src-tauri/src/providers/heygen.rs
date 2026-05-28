use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use futures::StreamExt;
use tokio::io::AsyncWriteExt;
use crate::error::{AppError, Result};

#[derive(Debug, Serialize, Deserialize)]
pub struct LipSyncRequest {
    pub video_path: String,
    pub audio_path: String,
    pub title: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct LipSyncResult {
    pub local_path: String,
    pub file_size: Option<i64>,
    pub cost_usd: Option<f64>,
}

pub async fn submit_lipsync(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &LipSyncRequest,
    assets_dir: &PathBuf,
    task_id: &str,
) -> Result<LipSyncResult> {
    // Step 1: Upload video to HeyGen (or use file path directly via multipart)
    let video_bytes = tokio::fs::read(&req.video_path).await
        .map_err(|e| AppError::Task(format!("Failed to read video: {e}")))?;
    let audio_bytes = tokio::fs::read(&req.audio_path).await
        .map_err(|e| AppError::Task(format!("Failed to read audio: {e}")))?;

    let video_ext = std::path::Path::new(&req.video_path)
        .extension().and_then(|e| e.to_str()).unwrap_or("mp4");
    let audio_ext = std::path::Path::new(&req.audio_path)
        .extension().and_then(|e| e.to_str()).unwrap_or("mp3");

    // Upload video asset
    let video_part = reqwest::multipart::Part::bytes(video_bytes)
        .file_name(format!("video.{video_ext}"))
        .mime_str(&format!("video/{video_ext}")).unwrap_or_else(|_| {
            reqwest::multipart::Part::bytes(vec![])
        });
    let video_form = reqwest::multipart::Form::new().part("file", video_part);

    let video_upload_resp = client
        .post(format!("{base_url}/v1/asset"))
        .header("X-Api-Key", api_key)
        .multipart(video_form)
        .send()
        .await?;

    if !video_upload_resp.status().is_success() {
        let status = video_upload_resp.status().as_u16();
        let text = video_upload_resp.text().await.unwrap_or_default();
        return Err(AppError::Api { code: status, message: text, provider: "heygen".into() });
    }

    #[derive(Deserialize)]
    struct AssetResp { data: AssetData }
    #[derive(Deserialize)]
    struct AssetData { id: String, #[allow(dead_code)] url: Option<String> }

    let video_asset: AssetResp = video_upload_resp.json().await?;
    let video_asset_id = video_asset.data.id;

    // Upload audio asset
    let audio_part = reqwest::multipart::Part::bytes(audio_bytes)
        .file_name(format!("audio.{audio_ext}"))
        .mime_str(&format!("audio/{audio_ext}")).unwrap_or_else(|_| {
            reqwest::multipart::Part::bytes(vec![])
        });
    let audio_form = reqwest::multipart::Form::new().part("file", audio_part);

    let audio_upload_resp = client
        .post(format!("{base_url}/v1/asset"))
        .header("X-Api-Key", api_key)
        .multipart(audio_form)
        .send()
        .await?;

    if !audio_upload_resp.status().is_success() {
        let status = audio_upload_resp.status().as_u16();
        let text = audio_upload_resp.text().await.unwrap_or_default();
        return Err(AppError::Api { code: status, message: text, provider: "heygen".into() });
    }

    let audio_asset: AssetResp = audio_upload_resp.json().await?;
    let audio_asset_id = audio_asset.data.id;

    // Step 2: Submit lip sync job
    let body = serde_json::json!({
        "video_inputs": [{
            "character": {
                "type": "talking_photo",
                "talking_photo_id": video_asset_id
            },
            "voice": {
                "type": "audio",
                "audio_asset_id": audio_asset_id
            }
        }],
        "dimension": { "width": 1280, "height": 720 },
        "title": req.title.as_deref().unwrap_or("AI Creator Lip Sync")
    });

    let submit_resp = client
        .post(format!("{base_url}/v2/video/generate"))
        .header("X-Api-Key", api_key)
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await?;

    if !submit_resp.status().is_success() {
        let status = submit_resp.status().as_u16();
        let text = submit_resp.text().await.unwrap_or_default();
        return Err(AppError::Api { code: status, message: text, provider: "heygen".into() });
    }

    #[derive(Deserialize)]
    struct GenerateResp { data: GenerateData }
    #[derive(Deserialize)]
    struct GenerateData { video_id: String }

    let gen_resp: GenerateResp = submit_resp.json().await?;
    let video_id = gen_resp.data.video_id;

    // Step 3: Poll for completion (max 10 min)
    for _ in 0..120 {
        tokio::time::sleep(tokio::time::Duration::from_secs(5)).await;

        let status_resp = client
            .get(format!("{base_url}/v1/video_status.get?video_id={video_id}"))
            .header("X-Api-Key", api_key)
            .send()
            .await?;

        #[derive(Deserialize)]
        struct StatusResp { data: StatusData }
        #[derive(Deserialize)]
        struct StatusData {
            status: String,
            video_url: Option<String>,
            error: Option<String>,
        }

        let status: StatusResp = status_resp.json().await?;

        match status.data.status.as_str() {
            "completed" => {
                let url = status.data.video_url
                    .ok_or_else(|| AppError::Task("No video URL in response".into()))?;

                let local_path = download_video(client, &url, assets_dir, task_id).await?;
                let file_size = tokio::fs::metadata(&local_path).await.ok().map(|m| m.len() as i64);

                return Ok(LipSyncResult {
                    local_path,
                    file_size,
                    cost_usd: Some(0.10), // HeyGen charges per credit
                });
            }
            "failed" => {
                return Err(AppError::Task(
                    status.data.error.unwrap_or_else(|| "Lip sync generation failed".into())
                ));
            }
            _ => continue,
        }
    }

    Err(AppError::Task("Lip sync timed out after 10 minutes".into()))
}

async fn download_video(
    client: &Client,
    url: &str,
    assets_dir: &PathBuf,
    task_id: &str,
) -> Result<String> {
    let dest = assets_dir.join(format!("{task_id}_lipsync.mp4"));

    let resp = client.get(url).send().await?;
    if !resp.status().is_success() {
        return Err(AppError::Task(format!("Download failed: {}", resp.status())));
    }

    let mut file = tokio::fs::File::create(&dest).await
        .map_err(|e| AppError::Task(format!("Failed to create file: {e}")))?;

    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        file.write_all(&chunk).await
            .map_err(|e| AppError::Task(format!("Write error: {e}")))?;
    }
    file.flush().await.ok();

    Ok(dest.to_string_lossy().to_string())
}
