use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use futures::StreamExt;
use tokio::io::AsyncWriteExt;
use crate::error::{AppError, Result};

#[derive(Debug, Serialize, Deserialize)]
pub struct UpscaleRequest {
    pub image_path: String,
    pub scale: u32,      // 2 or 4
    pub model: String,   // "real-esrgan" | "esrgan-v1-x2plus"
}

#[derive(Debug, Serialize, Deserialize)]
pub struct UpscaleResult {
    pub local_path: String,
    pub file_size: Option<i64>,
    pub cost_usd: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct PredictionResponse {
    id: String,
    status: String,
    output: Option<serde_json::Value>,
    error: Option<String>,
}

pub async fn upscale_image(
    client: &Client,
    api_key: &str,
    req: &UpscaleRequest,
    assets_dir: &PathBuf,
    task_id: &str,
) -> Result<UpscaleResult> {
    // Read and base64-encode the input image
    let image_bytes = tokio::fs::read(&req.image_path).await
        .map_err(|e| AppError::Task(format!("Failed to read image: {e}")))?;
    let b64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &image_bytes);

    let ext = std::path::Path::new(&req.image_path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png");
    let mime = if ext == "jpg" || ext == "jpeg" { "image/jpeg" } else { "image/png" };
    let data_uri = format!("data:{mime};base64,{b64}");

    // Choose model version based on scale
    let (model_owner, model_name) = match req.model.as_str() {
        "esrgan-v1-x2plus" => ("nightmareai", "real-esrgan"),
        _ => ("nightmareai", "real-esrgan"),
    };

    let body = serde_json::json!({
        "version": "42fed1c4974146d4d2414e2be2c5277c7fcf05fcc3a73abf41610695738c1d7b",
        "input": {
            "image": data_uri,
            "scale": req.scale,
            "face_enhance": false
        }
    });

    let resp = client
        .post(format!("https://api.replicate.com/v1/models/{model_owner}/{model_name}/predictions"))
        .header("Authorization", format!("Token {api_key}"))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await?;

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        return Err(AppError::Api { code: status, message: text, provider: "replicate".into() });
    }

    let prediction: PredictionResponse = resp.json().await?;
    let prediction_id = prediction.id;

    // Poll until complete (max 5 min)
    for _ in 0..60 {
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

                let local_path = download_file(client, &output_url, assets_dir, task_id, "png").await?;
                let file_size = tokio::fs::metadata(&local_path).await.ok().map(|m| m.len() as i64);

                return Ok(UpscaleResult {
                    local_path,
                    file_size,
                    cost_usd: Some(0.002), // ~$0.002 per prediction
                });
            }
            "failed" | "canceled" => {
                return Err(AppError::Task(
                    status.error.unwrap_or_else(|| "Upscale prediction failed".into())
                ));
            }
            _ => continue,
        }
    }

    Err(AppError::Task("Upscale timed out after 5 minutes".into()))
}

async fn download_file(
    client: &Client,
    url: &str,
    assets_dir: &PathBuf,
    task_id: &str,
    ext: &str,
) -> Result<String> {
    let filename = format!("{task_id}_upscaled.{ext}");
    let dest = assets_dir.join(&filename);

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
