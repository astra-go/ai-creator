use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::Path;
use tokio::io::AsyncWriteExt;
use crate::error::{AppError, Result};

#[derive(Debug, Serialize, Deserialize)]
pub struct VideoGenRequest {
    pub prompt: String,
    pub model: String,
    pub duration: Option<u32>,
    pub resolution: Option<String>,
    pub image_path: Option<String>,
    pub motion_strength: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct VideoGenResult {
    pub local_path: String,
    pub file_size: Option<i64>,
    pub cost_usd: Option<f64>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct RemoteJobStatus {
    pub job_id: String,
    pub status: String, // "pending" | "running" | "succeeded" | "failed"
    pub output_url: Option<String>,
    pub error: Option<String>,
    pub progress: Option<f64>,
}

/// Submit a video generation job, returns remote job ID
pub async fn submit_video_job(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &VideoGenRequest,
) -> Result<String> {
    // Runway Gen-3 Alpha API
    let mut body = json!({
        "promptText": req.prompt,
        "model": req.model,
        "duration": req.duration.unwrap_or(5),
        "ratio": req.resolution.as_deref().unwrap_or("1280:720"),
    });

    // Image-to-video: attach image as base64
    if let Some(img_path) = &req.image_path {
        let bytes = tokio::fs::read(img_path).await?;
        let b64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &bytes);
        let ext = Path::new(img_path)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("jpeg");
        body["promptImage"] = json!(format!("data:image/{};base64,{}", ext, b64));
    }

    let response = client
        .post(format!("{}/v1/image_to_video", base_url))
        .bearer_auth(api_key)
        .header("X-Runway-Version", "2024-11-06")
        .json(&body)
        .send()
        .await?;

    if !response.status().is_success() {
        let status = response.status().as_u16();
        let text = response.text().await.unwrap_or_default();
        return Err(AppError::Api { code: status, message: text, provider: "runway".to_string() });
    }

    let val: serde_json::Value = response.json().await?;
    val.get("id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| AppError::Api {
            code: 200,
            message: "Missing job id in response".to_string(),
            provider: "runway".to_string(),
        })
}

/// Poll job status
pub async fn poll_video_job(
    client: &Client,
    base_url: &str,
    api_key: &str,
    job_id: &str,
) -> Result<RemoteJobStatus> {
    let response = client
        .get(format!("{}/v1/tasks/{}", base_url, job_id))
        .bearer_auth(api_key)
        .header("X-Runway-Version", "2024-11-06")
        .send()
        .await?;

    if !response.status().is_success() {
        let status = response.status().as_u16();
        let text = response.text().await.unwrap_or_default();
        return Err(AppError::Api { code: status, message: text, provider: "runway".to_string() });
    }

    let val: serde_json::Value = response.json().await?;
    let status = val.get("status").and_then(|v| v.as_str()).unwrap_or("unknown").to_string();
    let output_url = val.get("output")
        .and_then(|o| o.as_array())
        .and_then(|a| a.first())
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let error = val.get("failure").and_then(|v| v.as_str()).map(|s| s.to_string());
    let progress = val.get("progress").and_then(|v| v.as_f64());

    Ok(RemoteJobStatus { job_id: job_id.to_string(), status, output_url, error, progress })
}

/// Download completed video
pub async fn download_video(
    client: &Client,
    url: &str,
    output_dir: &Path,
    task_id: &str,
) -> Result<VideoGenResult> {
    use futures::StreamExt;

    tokio::fs::create_dir_all(output_dir).await?;
    let filename = format!("{}_video.mp4", task_id);
    let dest = output_dir.join(&filename);
    let mut file = tokio::fs::File::create(&dest).await?;

    let response = client.get(url).send().await?;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        file.write_all(&chunk).await?;
    }
    file.flush().await?;

    let file_size = tokio::fs::metadata(&dest).await.ok().map(|m| m.len() as i64);

    Ok(VideoGenResult {
        local_path: dest.to_string_lossy().to_string(),
        file_size,
        cost_usd: Some(0.25), // Runway Gen-3 ~$0.05/s × 5s
    })
}
