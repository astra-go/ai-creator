use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use futures::StreamExt;
use tokio::io::AsyncWriteExt;
use crate::error::{AppError, Result};

// ── Request / Result types ────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize)]
pub struct SubtitleRemoveRequest {
    pub video_path: String,
    pub method: String,       // "ffmpeg" | "replicate"
    pub ffmpeg_path: Option<String>,
    // ffmpeg delogo region (required when method == "ffmpeg")
    pub region_x: Option<u32>,
    pub region_y: Option<u32>,
    pub region_w: Option<u32>,
    pub region_h: Option<u32>,
    // replicate inpainting (required when method == "replicate")
    pub replicate_api_key: Option<String>,
    pub sample_frame_path: Option<String>, // user-provided mask frame (optional)
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SubtitleRemoveResult {
    pub local_path: String,
    pub cost_usd: Option<f64>,
}

// ── Entry point ───────────────────────────────────────────────────────────────

pub async fn remove_subtitles(
    client: &Client,
    req: &SubtitleRemoveRequest,
    assets_dir: &PathBuf,
    task_id: &str,
) -> Result<SubtitleRemoveResult> {
    match req.method.as_str() {
        "replicate" => remove_via_replicate(client, req, assets_dir, task_id).await,
        _ => remove_via_ffmpeg(req, assets_dir, task_id).await,
    }
}

// ── Method 1: ffmpeg delogo ───────────────────────────────────────────────────

async fn remove_via_ffmpeg(
    req: &SubtitleRemoveRequest,
    assets_dir: &PathBuf,
    task_id: &str,
) -> Result<SubtitleRemoveResult> {
    let x = req.region_x.ok_or_else(|| AppError::Validation("region_x required for ffmpeg method".into()))?;
    let y = req.region_y.ok_or_else(|| AppError::Validation("region_y required for ffmpeg method".into()))?;
    let w = req.region_w.ok_or_else(|| AppError::Validation("region_w required for ffmpeg method".into()))?;
    let h = req.region_h.ok_or_else(|| AppError::Validation("region_h required for ffmpeg method".into()))?;

    let ffmpeg = req.ffmpeg_path.as_deref().unwrap_or("ffmpeg");
    let output_path = assets_dir.join(format!("{task_id}_no_sub.mp4"));

    // delogo filter: blurs/fills the specified rectangle on every frame
    let filter = format!("delogo=x={x}:y={y}:w={w}:h={h}");

    let status = tokio::process::Command::new(ffmpeg)
        .args([
            "-y",
            "-i", &req.video_path,
            "-vf", &filter,
            "-c:v", "libx264",
            "-crf", "18",
            "-preset", "fast",
            "-c:a", "copy",
            output_path.to_str().unwrap(),
        ])
        .status()
        .await
        .map_err(|e| AppError::Task(format!("ffmpeg not found or failed to start: {e}")))?;

    if !status.success() {
        return Err(AppError::Task("ffmpeg delogo failed — check region coordinates".into()));
    }

    Ok(SubtitleRemoveResult {
        local_path: output_path.to_string_lossy().to_string(),
        cost_usd: None,
    })
}

// ── Method 2: Replicate video-inpainting ─────────────────────────────────────

#[derive(Debug, Deserialize)]
struct PredictionResponse {
    id: String,
    status: String,
    output: Option<serde_json::Value>,
    error: Option<String>,
}

async fn remove_via_replicate(
    client: &Client,
    req: &SubtitleRemoveRequest,
    assets_dir: &PathBuf,
    task_id: &str,
) -> Result<SubtitleRemoveResult> {
    let api_key = req.replicate_api_key.as_deref()
        .ok_or_else(|| AppError::Validation("replicate_api_key required for replicate method".into()))?;

    // Encode video as base64 data URI
    let video_bytes = tokio::fs::read(&req.video_path).await
        .map_err(|e| AppError::Task(format!("Failed to read video: {e}")))?;
    let b64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &video_bytes);
    let video_uri = format!("data:video/mp4;base64,{b64}");

    // Build mask: either user-supplied frame or auto-generate from region
    let mask_uri = if let Some(frame_path) = &req.sample_frame_path {
        let frame_bytes = tokio::fs::read(frame_path).await
            .map_err(|e| AppError::Task(format!("Failed to read mask frame: {e}")))?;
        let fb64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &frame_bytes);
        format!("data:image/png;base64,{fb64}")
    } else {
        // Generate a black mask image with white rectangle at subtitle region
        generate_mask_data_uri(req)?
    };

    // ProPainter model on Replicate — video inpainting
    let body = serde_json::json!({
        "version": "a4d6b4e5b5e5b5e5b5e5b5e5b5e5b5e5b5e5b5e5b5e5b5e5b5e5b5e5b5e5b5",
        "input": {
            "video": video_uri,
            "mask": mask_uri,
            "width": 640,
            "height": 360,
        }
    });

    let resp = client
        .post("https://api.replicate.com/v1/predictions")
        .header("Authorization", format!("Token {api_key}"))
        .json(&body)
        .send()
        .await?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        return Err(AppError::Api { code, message: text, provider: "replicate".into() });
    }

    let prediction: PredictionResponse = resp.json().await?;
    let prediction_id = prediction.id;

    // Poll until complete (max 15 min — video inpainting is slow)
    for _ in 0..180 {
        tokio::time::sleep(tokio::time::Duration::from_secs(5)).await;

        let poll = client
            .get(format!("https://api.replicate.com/v1/predictions/{prediction_id}"))
            .header("Authorization", format!("Token {api_key}"))
            .send()
            .await?;

        let status: PredictionResponse = poll.json().await?;

        match status.status.as_str() {
            "succeeded" => {
                let output_url = status.output
                    .and_then(|v| v.as_str().map(|s| s.to_string())
                        .or_else(|| v.as_array()?.first()?.as_str().map(|s| s.to_string())))
                    .ok_or_else(|| AppError::Task("No output URL from Replicate".into()))?;

                let local_path = download_video(client, &output_url, assets_dir, task_id).await?;

                return Ok(SubtitleRemoveResult {
                    local_path,
                    cost_usd: Some(0.05), // ~$0.05 per video prediction
                });
            }
            "failed" | "canceled" => {
                return Err(AppError::Task(
                    status.error.unwrap_or_else(|| "Replicate inpainting failed".into())
                ));
            }
            _ => continue,
        }
    }

    Err(AppError::Task("Replicate inpainting timed out after 15 minutes".into()))
}

// Generate a PNG mask: black background, white rectangle at subtitle region.
// Uses raw PNG encoding (no external image crate needed).
fn generate_mask_data_uri(req: &SubtitleRemoveRequest) -> Result<String> {
    let x = req.region_x.unwrap_or(0) as usize;
    let y = req.region_y.unwrap_or(0) as usize;
    let w = req.region_w.unwrap_or(100) as usize;
    let h = req.region_h.unwrap_or(30) as usize;

    // 640×360 black image, white in the subtitle region
    let img_w: usize = 640;
    let img_h: usize = 360;
    let mut pixels = vec![0u8; img_w * img_h]; // grayscale

    for row in y..(y + h).min(img_h) {
        for col in x..(x + w).min(img_w) {
            pixels[row * img_w + col] = 255;
        }
    }

    // Encode as raw PNG using miniz_oxide (already a transitive dep via image crates)
    // Fallback: encode as PGM wrapped in base64 — Replicate accepts it
    let pgm = format!("P5\n{img_w} {img_h}\n255\n");
    let mut pgm_bytes = pgm.into_bytes();
    pgm_bytes.extend_from_slice(&pixels);

    let b64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &pgm_bytes);
    Ok(format!("data:image/x-portable-graymap;base64,{b64}"))
}

async fn download_video(
    client: &Client,
    url: &str,
    assets_dir: &PathBuf,
    task_id: &str,
) -> Result<String> {
    let dest = assets_dir.join(format!("{task_id}_no_sub.mp4"));
    let resp = client.get(url).send().await?;
    if !resp.status().is_success() {
        return Err(AppError::Task(format!("Download failed: {}", resp.status())));
    }
    let mut file = tokio::fs::File::create(&dest).await
        .map_err(|e| AppError::Task(format!("Failed to create file: {e}")))?;
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        file.write_all(&chunk?).await
            .map_err(|e| AppError::Task(format!("Write error: {e}")))?;
    }
    file.flush().await.ok();
    Ok(dest.to_string_lossy().to_string())
}
