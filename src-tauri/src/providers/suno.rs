use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use futures::StreamExt;
use tokio::io::AsyncWriteExt;
use crate::error::{AppError, Result};

#[derive(Debug, Serialize, Deserialize)]
pub struct MusicGenRequest {
    pub prompt: String,
    pub lyrics: Option<String>,
    pub style: Option<String>,
    pub title: Option<String>,
    pub duration: Option<u32>, // seconds, 30-240
    pub instrumental: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct MusicGenResult {
    pub local_paths: Vec<String>,
    pub titles: Vec<String>,
    pub cost_usd: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct SunoClip {
    id: String,
    title: Option<String>,
    status: String,
    audio_url: Option<String>,
    error_message: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GenerateResponse {
    clips: Vec<SunoClip>,
}

pub async fn generate_music(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &MusicGenRequest,
    assets_dir: &PathBuf,
    task_id: &str,
) -> Result<MusicGenResult> {
    // Submit generation request
    let body = if req.lyrics.is_some() {
        // Custom mode with lyrics
        serde_json::json!({
            "prompt": req.lyrics,
            "tags": req.style.as_deref().unwrap_or(""),
            "title": req.title.as_deref().unwrap_or("AI Creator Music"),
            "make_instrumental": req.instrumental,
            "wait_audio": false
        })
    } else {
        // Description mode
        serde_json::json!({
            "gpt_description_prompt": req.prompt,
            "make_instrumental": req.instrumental,
            "wait_audio": false
        })
    };

    let endpoint = if req.lyrics.is_some() {
        format!("{base_url}/api/custom_generate")
    } else {
        format!("{base_url}/api/generate")
    };

    let resp = client
        .post(&endpoint)
        .header("Authorization", format!("Bearer {api_key}"))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        return Err(AppError::Api { code, message: text, provider: "suno".into() });
    }

    let gen: GenerateResponse = resp.json().await?;
    if gen.clips.is_empty() {
        return Err(AppError::Task("Suno returned no clips".into()));
    }

    let clip_ids: Vec<String> = gen.clips.iter().map(|c| c.id.clone()).collect();

    // Poll until all clips are complete (max 5 min)
    for _ in 0..60 {
        tokio::time::sleep(tokio::time::Duration::from_secs(5)).await;

        let ids_param = clip_ids.join(",");
        let feed_resp = client
            .get(format!("{base_url}/api/feed/?ids={ids_param}"))
            .header("Authorization", format!("Bearer {api_key}"))
            .send()
            .await?;

        if !feed_resp.status().is_success() {
            continue;
        }

        // Feed returns array directly
        let clips: Vec<SunoClip> = feed_resp.json().await.unwrap_or_default();

        let all_done = clips.iter().all(|c| {
            matches!(c.status.as_str(), "complete" | "error" | "failed")
        });

        if all_done {
            let mut local_paths = vec![];
            let mut titles = vec![];

            for (i, clip) in clips.iter().enumerate() {
                if let Some(err) = &clip.error_message {
                    if !err.is_empty() {
                        return Err(AppError::Task(format!("Clip generation failed: {err}")));
                    }
                }

                if let Some(url) = &clip.audio_url {
                    let filename = format!("{task_id}_{i}.mp3");
                    let dest = assets_dir.join(&filename);

                    let dl = client.get(url).send().await?;
                    if dl.status().is_success() {
                        let mut file = tokio::fs::File::create(&dest).await
                            .map_err(|e| AppError::Task(format!("Failed to create file: {e}")))?;
                        let mut stream = dl.bytes_stream();
                        while let Some(chunk) = stream.next().await {
                            file.write_all(&chunk?).await
                                .map_err(|e| AppError::Task(format!("Write error: {e}")))?;
                        }
                        file.flush().await.ok();
                        local_paths.push(dest.to_string_lossy().to_string());
                        titles.push(clip.title.clone().unwrap_or_else(|| format!("Track {}", i + 1)));
                    }
                }
            }

            if local_paths.is_empty() {
                return Err(AppError::Task("No audio URLs in completed clips".into()));
            }

            return Ok(MusicGenResult {
                local_paths,
                titles,
                cost_usd: Some(0.02), // ~$0.02 per generation
            });
        }
    }

    Err(AppError::Task("Music generation timed out after 5 minutes".into()))
}
