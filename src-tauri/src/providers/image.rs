use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::Path;
use tokio::io::AsyncWriteExt;
use crate::error::{AppError, Result};

#[derive(Debug, Serialize, Deserialize)]
pub struct ImageGenRequest {
    pub model: String,
    pub prompt: String,
    pub size: String,
    pub quality: Option<String>,
    pub style: Option<String>,
    pub n: Option<u32>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ImageGenResult {
    pub local_paths: Vec<String>,
    pub cost_usd: Option<f64>,
}

pub async fn generate_image(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &ImageGenRequest,
    output_dir: &Path,
    task_id: &str,
) -> Result<ImageGenResult> {
    let body = json!({
        "model": req.model,
        "prompt": req.prompt,
        "size": req.size,
        "quality": req.quality.as_deref().unwrap_or("standard"),
        "style": req.style.as_deref().unwrap_or("vivid"),
        "n": req.n.unwrap_or(1),
        "response_format": "url",
    });

    let response = client
        .post(format!("{}/v1/images/generations", base_url))
        .bearer_auth(api_key)
        .json(&body)
        .send()
        .await?;

    if !response.status().is_success() {
        let status = response.status().as_u16();
        let text = response.text().await.unwrap_or_default();
        return Err(AppError::Api {
            code: status,
            message: text,
            provider: "openai".to_string(),
        });
    }

    let resp_json: serde_json::Value = response.json().await?;
    let data = resp_json
        .get("data")
        .and_then(|d| d.as_array())
        .ok_or_else(|| AppError::Api {
            code: 200,
            message: "Invalid response: missing data array".to_string(),
            provider: "openai".to_string(),
        })?;

    tokio::fs::create_dir_all(output_dir).await?;

    let mut local_paths = vec![];
    for (i, item) in data.iter().enumerate() {
        let url = item
            .get("url")
            .and_then(|u| u.as_str())
            .ok_or_else(|| AppError::Api {
                code: 200,
                message: "Missing image URL in response".to_string(),
                provider: "openai".to_string(),
            })?;

        let filename = format!("{}_img_{}.png", task_id, i);
        let dest = output_dir.join(&filename);
        download_image(client, url, &dest).await?;
        local_paths.push(dest.to_string_lossy().to_string());
    }

    let cost_usd = estimate_image_cost(&req.model, &req.size, req.quality.as_deref(), req.n.unwrap_or(1));

    Ok(ImageGenResult { local_paths, cost_usd })
}

async fn download_image(client: &Client, url: &str, dest: &Path) -> Result<()> {
    use futures::StreamExt;

    let response = client.get(url).send().await?;
    let mut file = tokio::fs::File::create(dest).await?;
    let mut stream = response.bytes_stream();

    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        file.write_all(&chunk).await?;
    }
    file.flush().await?;
    Ok(())
}

fn estimate_image_cost(model: &str, size: &str, quality: Option<&str>, n: u32) -> Option<f64> {
    // DALL-E 3 pricing
    let unit_cost = if model.contains("dall-e-3") {
        match (size, quality.unwrap_or("standard")) {
            ("1024x1024", "standard") => 0.040,
            ("1024x1024", "hd") => 0.080,
            ("1792x1024" | "1024x1792", "standard") => 0.080,
            ("1792x1024" | "1024x1792", "hd") => 0.120,
            _ => 0.040,
        }
    } else {
        return None;
    };
    Some(unit_cost * n as f64)
}
