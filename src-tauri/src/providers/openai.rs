use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::AppHandle;
use tauri::Emitter;
use crate::error::{AppError, Result};

#[derive(Debug, Serialize, Deserialize)]
pub struct TextGenRequest {
    pub model: String,
    pub prompt: String,
    pub system_prompt: Option<String>,
    pub max_tokens: Option<u32>,
    pub temperature: Option<f32>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct TextGenResult {
    pub content: String,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub cost_usd: Option<f64>,
}

pub async fn generate_text_streaming(
    client: &Client,
    base_url: &str,
    api_key: &str,
    task_id: &str,
    req: &TextGenRequest,
    app: &AppHandle,
) -> Result<TextGenResult> {
    use futures::StreamExt;

    let mut messages = vec![];
    if let Some(sys) = &req.system_prompt {
        messages.push(json!({ "role": "system", "content": sys }));
    }
    messages.push(json!({ "role": "user", "content": req.prompt }));

    let body = json!({
        "model": req.model,
        "messages": messages,
        "max_tokens": req.max_tokens.unwrap_or(2048),
        "temperature": req.temperature.unwrap_or(0.7),
        "stream": true,
    });

    let response = client
        .post(format!("{}/v1/chat/completions", base_url))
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

    let mut full_content = String::new();
    let mut input_tokens: Option<i64> = None;
    let mut output_tokens: Option<i64> = None;
    let mut stream = response.bytes_stream();

    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        let text = String::from_utf8_lossy(&chunk);

        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() || line == "data: [DONE]" {
                continue;
            }
            let Some(data) = line.strip_prefix("data: ") else { continue };

            let Ok(val) = serde_json::from_str::<serde_json::Value>(data) else { continue };

            // Extract delta content
            if let Some(delta_content) = val
                .get("choices")
                .and_then(|c| c.get(0))
                .and_then(|c| c.get("delta"))
                .and_then(|d| d.get("content"))
                .and_then(|c| c.as_str())
            {
                full_content.push_str(delta_content);
                app.emit("task:stream", json!({
                    "task_id": task_id,
                    "delta": delta_content,
                    "content": full_content,
                })).ok();
            }

            // Extract usage from final chunk
            if let Some(usage) = val.get("usage") {
                input_tokens = usage.get("prompt_tokens").and_then(|v| v.as_i64());
                output_tokens = usage.get("completion_tokens").and_then(|v| v.as_i64());
            }
        }
    }

    let cost_usd = estimate_cost(&req.model, input_tokens, output_tokens);

    Ok(TextGenResult {
        content: full_content,
        input_tokens,
        output_tokens,
        cost_usd,
    })
}

fn estimate_cost(model: &str, input: Option<i64>, output: Option<i64>) -> Option<f64> {
    // Rough pricing per 1M tokens (USD)
    let (input_price, output_price) = match model {
        m if m.contains("gpt-4o") => (5.0, 15.0),
        m if m.contains("gpt-4") => (30.0, 60.0),
        m if m.contains("gpt-3.5") => (0.5, 1.5),
        _ => return None,
    };
    let i = input? as f64 / 1_000_000.0;
    let o = output? as f64 / 1_000_000.0;
    Some(i * input_price + o * output_price)
}
