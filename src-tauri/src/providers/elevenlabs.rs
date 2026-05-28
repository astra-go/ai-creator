use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::Path;
use tokio::io::AsyncWriteExt;
use crate::error::{AppError, Result};

#[derive(Debug, Serialize, Deserialize)]
pub struct TtsRequest {
    pub text: String,
    pub voice_id: String,
    pub model_id: Option<String>,
    pub stability: Option<f32>,
    pub similarity_boost: Option<f32>,
    pub style: Option<f32>,
    pub use_speaker_boost: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct VoiceCloneRequest {
    pub sample_audio_path: String,
    pub voice_name: String,
    pub description: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct AudioGenResult {
    pub local_path: String,
    pub file_size: Option<i64>,
    pub cost_usd: Option<f64>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ElevenLabsVoice {
    pub voice_id: String,
    pub name: String,
    pub category: Option<String>,
}

pub async fn list_voices(
    client: &Client,
    base_url: &str,
    api_key: &str,
) -> Result<Vec<ElevenLabsVoice>> {
    let response = client
        .get(format!("{}/v1/voices", base_url))
        .header("xi-api-key", api_key)
        .send()
        .await?;

    if !response.status().is_success() {
        let status = response.status().as_u16();
        let text = response.text().await.unwrap_or_default();
        return Err(AppError::Api { code: status, message: text, provider: "elevenlabs".to_string() });
    }

    let val: serde_json::Value = response.json().await?;
    let voices = val.get("voices")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|v| {
            Some(ElevenLabsVoice {
                voice_id: v.get("voice_id")?.as_str()?.to_string(),
                name: v.get("name")?.as_str()?.to_string(),
                category: v.get("category").and_then(|c| c.as_str()).map(|s| s.to_string()),
            })
        }).collect())
        .unwrap_or_default();

    Ok(voices)
}

pub async fn text_to_speech(
    client: &Client,
    base_url: &str,
    api_key: &str,
    req: &TtsRequest,
    output_dir: &Path,
    task_id: &str,
) -> Result<AudioGenResult> {
    use futures::StreamExt;

    let body = json!({
        "text": req.text,
        "model_id": req.model_id.as_deref().unwrap_or("eleven_multilingual_v2"),
        "voice_settings": {
            "stability": req.stability.unwrap_or(0.5),
            "similarity_boost": req.similarity_boost.unwrap_or(0.75),
            "style": req.style.unwrap_or(0.0),
            "use_speaker_boost": req.use_speaker_boost.unwrap_or(true),
        }
    });

    let response = client
        .post(format!("{}/v1/text-to-speech/{}", base_url, req.voice_id))
        .header("xi-api-key", api_key)
        .header("Accept", "audio/mpeg")
        .json(&body)
        .send()
        .await?;

    if !response.status().is_success() {
        let status = response.status().as_u16();
        let text = response.text().await.unwrap_or_default();
        return Err(AppError::Api { code: status, message: text, provider: "elevenlabs".to_string() });
    }

    tokio::fs::create_dir_all(output_dir).await?;
    let filename = format!("{}_tts.mp3", task_id);
    let dest = output_dir.join(&filename);
    let mut file = tokio::fs::File::create(&dest).await?;
    let mut stream = response.bytes_stream();

    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        file.write_all(&chunk).await?;
    }
    file.flush().await?;

    let file_size = tokio::fs::metadata(&dest).await.ok().map(|m| m.len() as i64);

    // ElevenLabs charges per character (~$0.30/1000 chars for Starter)
    let cost_usd = Some(req.text.len() as f64 * 0.0003);

    Ok(AudioGenResult {
        local_path: dest.to_string_lossy().to_string(),
        file_size,
        cost_usd,
    })
}

pub async fn clone_voice_and_speak(
    client: &Client,
    base_url: &str,
    api_key: &str,
    clone_req: &VoiceCloneRequest,
    tts_text: &str,
    output_dir: &Path,
    task_id: &str,
) -> Result<AudioGenResult> {
    // Step 1: Add voice (clone)
    let sample_bytes = tokio::fs::read(&clone_req.sample_audio_path).await?;
    let filename = std::path::Path::new(&clone_req.sample_audio_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("sample.mp3")
        .to_string();

    let part = reqwest::multipart::Part::bytes(sample_bytes)
        .file_name(filename)
        .mime_str("audio/mpeg")
        .map_err(|e| AppError::Task(e.to_string()))?;

    let form = reqwest::multipart::Form::new()
        .text("name", clone_req.voice_name.clone())
        .text("description", clone_req.description.clone().unwrap_or_default())
        .part("files", part);

    let clone_resp = client
        .post(format!("{}/v1/voices/add", base_url))
        .header("xi-api-key", api_key)
        .multipart(form)
        .send()
        .await?;

    if !clone_resp.status().is_success() {
        let status = clone_resp.status().as_u16();
        let text = clone_resp.text().await.unwrap_or_default();
        return Err(AppError::Api { code: status, message: text, provider: "elevenlabs".to_string() });
    }

    let clone_val: serde_json::Value = clone_resp.json().await?;
    let voice_id = clone_val.get("voice_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| AppError::Api {
            code: 200,
            message: "Missing voice_id in clone response".to_string(),
            provider: "elevenlabs".to_string(),
        })?
        .to_string();

    // Step 2: TTS with cloned voice
    let tts_req = TtsRequest {
        text: tts_text.to_string(),
        voice_id,
        model_id: Some("eleven_multilingual_v2".to_string()),
        stability: Some(0.5),
        similarity_boost: Some(0.75),
        style: None,
        use_speaker_boost: Some(true),
    };

    text_to_speech(client, base_url, api_key, &tts_req, output_dir, task_id).await
}
