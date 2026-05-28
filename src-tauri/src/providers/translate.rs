use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use crate::error::{AppError, Result};

// ── Video Translation ─────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize)]
pub struct VideoTranslateRequest {
    pub video_path: String,
    pub source_language: String,  // e.g. "en", "zh", "auto"
    pub target_language: String,  // e.g. "zh", "en", "ja"
    pub voice_clone: bool,        // use ElevenLabs to re-voice
    pub burn_subtitles: bool,
    pub speaker_voice_id: Option<String>, // ElevenLabs voice_id for re-voicing
}

#[derive(Debug, Serialize, Deserialize)]
pub struct VideoTranslateResult {
    pub video_path: String,
    pub subtitle_path: Option<String>,
    pub cost_usd: Option<f64>,
}

// Whisper transcription response
#[derive(Debug, Deserialize)]
struct WhisperResponse {
    #[allow(dead_code)]
    text: String,
    segments: Option<Vec<WhisperSegment>>,
}

#[derive(Debug, Deserialize, Clone)]
pub struct WhisperSegment {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

// DeepL translation response
#[derive(Debug, Deserialize)]
struct DeepLResponse {
    translations: Vec<DeepLTranslation>,
}

#[derive(Debug, Deserialize)]
struct DeepLTranslation {
    text: String,
}

/// Full pipeline: Whisper → DeepL → ElevenLabs TTS → mux back
/// Returns the translated video path and optional SRT subtitle path.
pub async fn translate_video(
    client: &Client,
    openai_key: &str,
    deepl_key: &str,
    elevenlabs_key: Option<&str>,
    req: &VideoTranslateRequest,
    assets_dir: &PathBuf,
    task_id: &str,
) -> Result<VideoTranslateResult> {
    // Step 1: Extract audio from video using ffmpeg (shell command)
    let audio_path = assets_dir.join(format!("{task_id}_extracted.mp3"));
    let status = tokio::process::Command::new("ffmpeg")
        .args([
            "-y", "-i", &req.video_path,
            "-vn", "-acodec", "libmp3lame", "-q:a", "2",
            audio_path.to_str().unwrap_or(""),
        ])
        .status()
        .await
        .map_err(|e| AppError::Task(format!("ffmpeg not found or failed: {e}")))?;

    if !status.success() {
        return Err(AppError::Task("ffmpeg audio extraction failed".into()));
    }

    // Step 2: Transcribe with Whisper
    let audio_bytes = tokio::fs::read(&audio_path).await
        .map_err(|e| AppError::Task(format!("Failed to read extracted audio: {e}")))?;

    let audio_part = reqwest::multipart::Part::bytes(audio_bytes)
        .file_name("audio.mp3")
        .mime_str("audio/mpeg")
        .map_err(|e| AppError::Task(format!("MIME error: {e}")))?;

    let lang_param = if req.source_language == "auto" { None } else { Some(req.source_language.clone()) };

    let mut form = reqwest::multipart::Form::new()
        .part("file", audio_part)
        .text("model", "whisper-1")
        .text("response_format", "verbose_json");

    if let Some(lang) = lang_param {
        form = form.text("language", lang);
    }

    let whisper_resp = client
        .post("https://api.openai.com/v1/audio/transcriptions")
        .header("Authorization", format!("Bearer {openai_key}"))
        .multipart(form)
        .send()
        .await?;

    if !whisper_resp.status().is_success() {
        let code = whisper_resp.status().as_u16();
        let text = whisper_resp.text().await.unwrap_or_default();
        return Err(AppError::Api { code, message: text, provider: "openai-whisper".into() });
    }

    let whisper: WhisperResponse = whisper_resp.json().await?;
    let segments = whisper.segments.unwrap_or_default();

    // Step 3: Translate each segment with DeepL
    let texts: Vec<String> = segments.iter().map(|s| s.text.trim().to_string()).collect();
    let translated_texts = if texts.is_empty() {
        vec![]
    } else {
        translate_texts(client, deepl_key, &texts, &req.target_language).await?
    };

    // Step 4: Build SRT subtitle file
    let srt_path = assets_dir.join(format!("{task_id}_subtitles.srt"));
    let mut srt_content = String::new();
    for (i, (seg, translated)) in segments.iter().zip(translated_texts.iter()).enumerate() {
        srt_content.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            i + 1,
            format_srt_time(seg.start),
            format_srt_time(seg.end),
            translated
        ));
    }
    tokio::fs::write(&srt_path, &srt_content).await
        .map_err(|e| AppError::Task(format!("Failed to write SRT: {e}")))?;

    // Step 5: Optionally re-voice with ElevenLabs
    let final_video_path = if req.voice_clone {
        if let (Some(el_key), Some(voice_id)) = (elevenlabs_key, &req.speaker_voice_id) {
            revoice_video(
                client, el_key, voice_id, &req.video_path,
                &translated_texts, &segments, assets_dir, task_id,
            ).await?
        } else {
            // No re-voicing, just burn subtitles if requested
            burn_subtitles_to_video(&req.video_path, &srt_path, assets_dir, task_id).await?
        }
    } else if req.burn_subtitles {
        burn_subtitles_to_video(&req.video_path, &srt_path, assets_dir, task_id).await?
    } else {
        req.video_path.clone()
    };

    // Clean up temp audio
    tokio::fs::remove_file(&audio_path).await.ok();

    Ok(VideoTranslateResult {
        video_path: final_video_path,
        subtitle_path: Some(srt_path.to_string_lossy().to_string()),
        cost_usd: Some(0.05), // rough estimate
    })
}

async fn translate_texts(
    client: &Client,
    deepl_key: &str,
    texts: &[String],
    target_lang: &str,
) -> Result<Vec<String>> {
    // DeepL free API uses api-free.deepl.com, pro uses api.deepl.com
    let base = if deepl_key.ends_with(":fx") {
        "https://api-free.deepl.com"
    } else {
        "https://api.deepl.com"
    };

    let target = target_lang.to_uppercase();
    // DeepL uses ZH for Chinese
    let target = if target == "ZH" { "ZH-HANS".to_string() } else { target };

    let body: serde_json::Value = serde_json::json!({
        "text": texts,
        "target_lang": target
    });

    let resp = client
        .post(format!("{base}/v2/translate"))
        .header("Authorization", format!("DeepL-Auth-Key {deepl_key}"))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        return Err(AppError::Api { code, message: text, provider: "deepl".into() });
    }

    let deepl: DeepLResponse = resp.json().await?;
    Ok(deepl.translations.into_iter().map(|t| t.text).collect())
}

async fn revoice_video(
    client: &Client,
    el_key: &str,
    voice_id: &str,
    video_path: &str,
    texts: &[String],
    segments: &[WhisperSegment],
    assets_dir: &PathBuf,
    task_id: &str,
) -> Result<String> {
    // Generate TTS for each segment and concatenate
    let mut audio_parts: Vec<PathBuf> = vec![];

    for (i, (text, _seg)) in texts.iter().zip(segments.iter()).enumerate() {
        let part_path = assets_dir.join(format!("{task_id}_voice_{i}.mp3"));

        let body = serde_json::json!({
            "text": text,
            "model_id": "eleven_multilingual_v2",
            "voice_settings": { "stability": 0.5, "similarity_boost": 0.75 }
        });

        let resp = client
            .post(format!("https://api.elevenlabs.io/v1/text-to-speech/{voice_id}"))
            .header("xi-api-key", el_key)
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await?;

        if !resp.status().is_success() {
            let code = resp.status().as_u16();
            let text = resp.text().await.unwrap_or_default();
            return Err(AppError::Api { code, message: text, provider: "elevenlabs".into() });
        }

        let bytes = resp.bytes().await?;
        tokio::fs::write(&part_path, &bytes).await
            .map_err(|e| AppError::Task(format!("Failed to write audio part: {e}")))?;
        audio_parts.push(part_path);
    }

    // Build ffmpeg concat list
    let concat_list = assets_dir.join(format!("{task_id}_concat.txt"));
    let mut list_content = String::new();
    for part in &audio_parts {
        list_content.push_str(&format!("file '{}'\n", part.display()));
    }
    tokio::fs::write(&concat_list, &list_content).await.ok();

    let merged_audio = assets_dir.join(format!("{task_id}_merged_voice.mp3"));
    tokio::process::Command::new("ffmpeg")
        .args([
            "-y", "-f", "concat", "-safe", "0",
            "-i", concat_list.to_str().unwrap_or(""),
            "-c", "copy",
            merged_audio.to_str().unwrap_or(""),
        ])
        .status()
        .await
        .map_err(|e| AppError::Task(format!("ffmpeg concat failed: {e}")))?;

    // Mux new audio into original video
    let output_path = assets_dir.join(format!("{task_id}_translated.mp4"));
    tokio::process::Command::new("ffmpeg")
        .args([
            "-y",
            "-i", video_path,
            "-i", merged_audio.to_str().unwrap_or(""),
            "-c:v", "copy", "-map", "0:v:0", "-map", "1:a:0",
            "-shortest",
            output_path.to_str().unwrap_or(""),
        ])
        .status()
        .await
        .map_err(|e| AppError::Task(format!("ffmpeg mux failed: {e}")))?;

    // Cleanup temp files
    for part in &audio_parts { tokio::fs::remove_file(part).await.ok(); }
    tokio::fs::remove_file(&concat_list).await.ok();
    tokio::fs::remove_file(&merged_audio).await.ok();

    Ok(output_path.to_string_lossy().to_string())
}

async fn burn_subtitles_to_video(
    video_path: &str,
    srt_path: &PathBuf,
    assets_dir: &PathBuf,
    task_id: &str,
) -> Result<String> {
    let output_path = assets_dir.join(format!("{task_id}_subtitled.mp4"));

    let status = tokio::process::Command::new("ffmpeg")
        .args([
            "-y", "-i", video_path,
            "-vf", &format!("subtitles='{}'", srt_path.display()),
            "-c:a", "copy",
            output_path.to_str().unwrap_or(""),
        ])
        .status()
        .await
        .map_err(|e| AppError::Task(format!("ffmpeg subtitle burn failed: {e}")))?;

    if !status.success() {
        return Err(AppError::Task("Failed to burn subtitles into video".into()));
    }

    Ok(output_path.to_string_lossy().to_string())
}

fn format_srt_time(seconds: f64) -> String {
    let h = (seconds / 3600.0) as u32;
    let m = ((seconds % 3600.0) / 60.0) as u32;
    let s = (seconds % 60.0) as u32;
    let ms = ((seconds % 1.0) * 1000.0) as u32;
    format!("{h:02}:{m:02}:{s:02},{ms:03}")
}
