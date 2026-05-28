use tokio::sync::mpsc;
use sqlx::SqlitePool;
use std::path::PathBuf;
use std::sync::Arc;
use crate::db::{models::{Task, Asset}, queries};
use crate::keyring::KeyringManager;
use crate::providers::{create_http_client, openai, image, elevenlabs, runway, replicate, heygen, translate, suno, subtitle_remove};
use tracing::{info, error};

// Priority: lower number = higher priority (processed first)
fn task_priority(module: &str) -> u8 {
    match module {
        "text" | "image" => 0,   // fast, cheap — run first
        "audio" | "upscale" => 1,
        "video" | "music" | "lipsync" | "translate" | "subtitle_remove" => 2,
        _ => 1,
    }
}

pub async fn start_consumer(
    mut receiver: mpsc::Receiver<Task>,
    db: SqlitePool,
    app_handle: tauri::AppHandle,
    assets_dir: Arc<tokio::sync::Mutex<PathBuf>>,
    secrets_dir: PathBuf,
) {
    // Priority queue: Vec sorted by priority, drained FIFO within same priority
    let queue: Arc<tokio::sync::Mutex<Vec<Task>>> =
        Arc::new(tokio::sync::Mutex::new(Vec::new()));

    let queue_producer = queue.clone();
    let queue_consumer = queue.clone();

    let db_spawn = db.clone();
    let app_spawn = app_handle.clone();
    let assets_dir_spawn = assets_dir.clone();
    let secrets_dir = Arc::new(secrets_dir);

    tokio::spawn(async move {
        while let Some(task) = receiver.recv().await {
            let mut q = queue_producer.lock().await;
            let prio = task_priority(&task.module);
            let pos = q.partition_point(|t| task_priority(&t.module) <= prio);
            q.insert(pos, task);
        }
    });

    loop {
        let task = {
            let mut q = queue_consumer.lock().await;
            if q.is_empty() { None } else { Some(q.remove(0)) }
        };

        if let Some(task) = task {
            let db = db_spawn.clone();
            let app = app_spawn.clone();
            let dir_lock = assets_dir_spawn.clone();
            let sec = secrets_dir.clone();

            tokio::spawn(async move {
                // Snapshot the current assets_dir at task start time
                let dir = dir_lock.lock().await.clone();
                if let Err(e) = process_task(&db, &app, task, &dir, &sec).await {
                    error!("Task processing error: {e}");
                }
            });
        } else {
            tokio::time::sleep(tokio::time::Duration::from_millis(100)).await;
        }
    }
}

async fn process_task(
    db: &SqlitePool,
    app: &tauri::AppHandle,
    mut task: Task,
    assets_dir: &PathBuf,
    secrets_dir: &PathBuf,
) -> crate::error::Result<()> {
    use tauri::Emitter;

    task.status = "running".to_string();
    task.started_at = Some(chrono::Utc::now().to_rfc3339());
    queries::update_task(db, &task).await?;

    app.emit("task:updated", serde_json::json!({
        "task_id": task.id,
        "status": "running",
        "progress": 0
    })).ok();

    info!("Processing task {} (module: {})", task.id, task.module);

    let result = match task.module.as_str() {
        "text"      => dispatch_text(db, app, &task, secrets_dir).await,
        "image"     => dispatch_image(db, app, &task, assets_dir, secrets_dir).await,
        "audio"     => dispatch_audio(db, app, &task, assets_dir, secrets_dir).await,
        "video"     => dispatch_video(db, app, &task, assets_dir, secrets_dir).await,
        "upscale"   => dispatch_upscale(db, app, &task, assets_dir, secrets_dir).await,
        "lipsync"   => dispatch_lipsync(db, app, &task, assets_dir, secrets_dir).await,
        "translate" => dispatch_translate(db, app, &task, assets_dir, secrets_dir).await,
        "music"          => dispatch_music(db, app, &task, assets_dir, secrets_dir).await,
        "subtitle_remove" => dispatch_subtitle_remove(db, app, &task, assets_dir, secrets_dir).await,
        _ => Ok(vec![]),
    };

    match result {
        Ok(asset_ids) => {
            task.status = "success".to_string();
            task.progress = 1.0;
            task.completed_at = Some(chrono::Utc::now().to_rfc3339());
            queries::update_task(db, &task).await?;
            app.emit("task:completed", serde_json::json!({
                "task_id": task.id,
                "asset_ids": asset_ids,
            })).ok();
        }
        Err(e) => {
            error!("Task {} failed: {e}", task.id);
            task.status = "failed".to_string();
            task.error_message = Some(e.to_string());
            task.completed_at = Some(chrono::Utc::now().to_rfc3339());
            queries::update_task(db, &task).await?;
            app.emit("task:failed", serde_json::json!({
                "task_id": task.id,
                "error": e.to_string()
            })).ok();
        }
    }

    Ok(())
}

// ── Text ──────────────────────────────────────────────────────────────────────

async fn dispatch_text(
    db: &SqlitePool,
    app: &tauri::AppHandle,
    task: &Task,
    secrets_dir: &PathBuf,
) -> crate::error::Result<Vec<String>> {
    let params: openai::TextGenRequest = serde_json::from_str(&task.input_params)
        .map_err(|e| crate::error::AppError::Validation(format!("Invalid params: {e}")))?;

    let (key, provider) = get_key_and_provider(db, task, secrets_dir).await?;
    let client = create_http_client();

    let result = openai::generate_text_streaming(
        &client, &provider.base_url, &key, &task.id, &params, app,
    ).await?;

    let mut updated = queries::get_task(db, &task.id).await?;
    updated.cost_tokens = result.output_tokens;
    updated.cost_usd = result.cost_usd;
    updated.progress_message = Some(format!("生成完成，共 {} 字符", result.content.len()));
    queries::update_task(db, &updated).await?;

    Ok(vec![])
}

// ── Image ─────────────────────────────────────────────────────────────────────

async fn dispatch_image(
    db: &SqlitePool,
    app: &tauri::AppHandle,
    task: &Task,
    assets_dir: &PathBuf,
    secrets_dir: &PathBuf,
) -> crate::error::Result<Vec<String>> {
    use tauri::Emitter;

    let params: image::ImageGenRequest = serde_json::from_str(&task.input_params)
        .map_err(|e| crate::error::AppError::Validation(format!("Invalid params: {e}")))?;

    let (key, provider) = get_key_and_provider(db, task, secrets_dir).await?;

    app.emit("task:updated", serde_json::json!({
        "task_id": task.id, "status": "running", "progress": 0.1,
        "message": "正在生成图片..."
    })).ok();

    let client = create_http_client();
    let result = image::generate_image(
        &client, &provider.base_url, &key, &params, assets_dir, &task.id,
    ).await?;

    let asset_ids = save_assets(db, task, &result.local_paths, "image", result.cost_usd).await?;
    Ok(asset_ids)
}

// ── Audio ─────────────────────────────────────────────────────────────────────

async fn dispatch_audio(
    db: &SqlitePool,
    app: &tauri::AppHandle,
    task: &Task,
    assets_dir: &PathBuf,
    secrets_dir: &PathBuf,
) -> crate::error::Result<Vec<String>> {
    use tauri::Emitter;

    #[derive(serde::Deserialize)]
    struct AudioParams {
        mode: String, // "tts" | "clone"
        // TTS fields
        text: Option<String>,
        voice_id: Option<String>,
        model_id: Option<String>,
        stability: Option<f32>,
        similarity_boost: Option<f32>,
        // Clone fields
        sample_audio_path: Option<String>,
        voice_name: Option<String>,
        clone_text: Option<String>,
    }

    let params: AudioParams = serde_json::from_str(&task.input_params)
        .map_err(|e| crate::error::AppError::Validation(format!("Invalid params: {e}")))?;

    let (key, provider) = get_key_and_provider(db, task, secrets_dir).await?;
    let client = create_http_client();

    app.emit("task:updated", serde_json::json!({
        "task_id": task.id, "status": "running", "progress": 0.1,
        "message": "正在合成音频..."
    })).ok();

    let result = match params.mode.as_str() {
        "clone" => {
            let clone_req = elevenlabs::VoiceCloneRequest {
                sample_audio_path: params.sample_audio_path
                    .ok_or_else(|| crate::error::AppError::Validation("Missing sample_audio_path".into()))?,
                voice_name: params.voice_name
                    .ok_or_else(|| crate::error::AppError::Validation("Missing voice_name".into()))?,
                description: None,
            };
            let text = params.clone_text
                .ok_or_else(|| crate::error::AppError::Validation("Missing clone_text".into()))?;
            elevenlabs::clone_voice_and_speak(
                &client, &provider.base_url, &key, &clone_req, &text, assets_dir, &task.id,
            ).await?
        }
        _ => {
            let tts_req = elevenlabs::TtsRequest {
                text: params.text
                    .ok_or_else(|| crate::error::AppError::Validation("Missing text".into()))?,
                voice_id: params.voice_id
                    .ok_or_else(|| crate::error::AppError::Validation("Missing voice_id".into()))?,
                model_id: params.model_id,
                stability: params.stability,
                similarity_boost: params.similarity_boost,
                style: None,
                use_speaker_boost: Some(true),
            };
            elevenlabs::text_to_speech(
                &client, &provider.base_url, &key, &tts_req, assets_dir, &task.id,
            ).await?
        }
    };

    let asset_ids = save_assets(db, task, &[result.local_path], "audio", result.cost_usd).await?;
    Ok(asset_ids)
}

// ── Video ─────────────────────────────────────────────────────────────────────

async fn dispatch_video(
    db: &SqlitePool,
    app: &tauri::AppHandle,
    task: &Task,
    assets_dir: &PathBuf,
    secrets_dir: &PathBuf,
) -> crate::error::Result<Vec<String>> {
    use tauri::Emitter;

    let params: runway::VideoGenRequest = serde_json::from_str(&task.input_params)
        .map_err(|e| crate::error::AppError::Validation(format!("Invalid params: {e}")))?;

    let (key, provider) = get_key_and_provider(db, task, secrets_dir).await?;
    let client = create_http_client();

    app.emit("task:updated", serde_json::json!({
        "task_id": task.id, "status": "running", "progress": 0.05,
        "message": "提交视频生成任务..."
    })).ok();

    let job_id = runway::submit_video_job(&client, &provider.base_url, &key, &params).await?;

    let mut updated = queries::get_task(db, &task.id).await?;
    updated.remote_job_id = Some(job_id.clone());
    queries::update_task(db, &updated).await?;

    app.emit("task:updated", serde_json::json!({
        "task_id": task.id, "status": "running", "progress": 0.1,
        "message": format!("任务已提交，等待生成... (ID: {})", &job_id[..8.min(job_id.len())])
    })).ok();

    let max_polls = 120;
    let poll_interval = tokio::time::Duration::from_secs(5);

    for i in 0..max_polls {
        tokio::time::sleep(poll_interval).await;

        let status = runway::poll_video_job(&client, &provider.base_url, &key, &job_id).await?;

        let progress = status.progress.unwrap_or(0.1 + i as f64 / max_polls as f64 * 0.85);
        app.emit("task:updated", serde_json::json!({
            "task_id": task.id, "status": "running",
            "progress": progress,
            "message": format!("生成中... {:.0}%", progress * 100.0)
        })).ok();

        match status.status.as_str() {
            "SUCCEEDED" | "succeeded" => {
                let url = status.output_url.ok_or_else(|| crate::error::AppError::Task(
                    "Job succeeded but no output URL".to_string()
                ))?;

                app.emit("task:updated", serde_json::json!({
                    "task_id": task.id, "status": "running", "progress": 0.95,
                    "message": "下载视频..."
                })).ok();

                let result = runway::download_video(&client, &url, assets_dir, &task.id).await?;
                let asset_ids = save_assets(db, task, &[result.local_path], "video", result.cost_usd).await?;
                return Ok(asset_ids);
            }
            "FAILED" | "failed" => {
                return Err(crate::error::AppError::Task(
                    status.error.unwrap_or_else(|| "Video generation failed".to_string())
                ));
            }
            _ => continue,
        }
    }

    Err(crate::error::AppError::Task("Video generation timed out after 10 minutes".to_string()))
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async fn get_key_and_provider(
    db: &SqlitePool,
    task: &Task,
    secrets_dir: &PathBuf,
) -> crate::error::Result<(String, crate::db::models::Provider)> {
    let api_key_row = queries::get_api_key(db, &task.api_key_id).await?;
    let provider = queries::get_provider(db, &task.provider_id).await?;
    let keyring = KeyringManager::new(secrets_dir);
    let key = keyring.get(&api_key_row.keyring_key)?;
    Ok((key, provider))
}

async fn save_assets(
    db: &SqlitePool,
    task: &Task,
    paths: &[impl AsRef<str>],
    asset_type: &str,
    cost_usd: Option<f64>,
) -> crate::error::Result<Vec<String>> {
    let now = chrono::Utc::now().to_rfc3339();
    let mut ids = vec![];

    let ffmpeg_bin = match crate::db::queries::get_setting(db, "ffmpeg_path").await {
        Ok(Some(p)) if !p.is_empty() => p,
        _ => "ffmpeg".to_string(),
    };

    for path in paths {
        let path = path.as_ref();
        let file_size = tokio::fs::metadata(path).await.ok().map(|m| m.len() as i64);
        let thumbnail_path = generate_thumbnail(path, asset_type, &ffmpeg_bin).await;

        let asset = Asset {
            id: uuid::Uuid::new_v4().to_string(),
            task_id: task.id.clone(),
            asset_type: asset_type.to_string(),
            local_path: path.to_string(),
            thumbnail_path,
            file_size,
            duration_ms: None,
            width: None,
            height: None,
            metadata: None,
            created_at: now.clone(),
        };
        queries::insert_asset(db, &asset).await?;
        ids.push(asset.id);
    }

    if let Some(cost) = cost_usd {
        let mut updated = queries::get_task(db, &task.id).await?;
        updated.cost_usd = Some(cost);
        queries::update_task(db, &updated).await?;
    }

    Ok(ids)
}

async fn generate_thumbnail(path: &str, asset_type: &str, ffmpeg_bin: &str) -> Option<String> {
    let thumb_path = format!("{}.thumb.jpg", path);

    match asset_type {
        "video" => {
            let status = tokio::process::Command::new(ffmpeg_bin)
                .args(["-ss", "0.5", "-i", path, "-vframes", "1", "-q:v", "3", "-vf", "scale=320:-1", "-y", &thumb_path])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .await;
            match status {
                Ok(s) if s.success() => Some(thumb_path),
                _ => None,
            }
        }
        "image" => {
            let status = tokio::process::Command::new(ffmpeg_bin)
                .args(["-i", path, "-vf", "scale=320:-1", "-q:v", "3", "-y", &thumb_path])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .await;
            match status {
                Ok(s) if s.success() => Some(thumb_path),
                _ => Some(path.to_string()),
            }
        }
        _ => None,
    }
}

// ── Upscale ───────────────────────────────────────────────────────────────────

async fn dispatch_upscale(
    db: &SqlitePool,
    app: &tauri::AppHandle,
    task: &Task,
    assets_dir: &PathBuf,
    secrets_dir: &PathBuf,
) -> crate::error::Result<Vec<String>> {
    use tauri::Emitter;

    let params: replicate::UpscaleRequest = serde_json::from_str(&task.input_params)
        .map_err(|e| crate::error::AppError::Validation(format!("Invalid params: {e}")))?;

    let api_key_row = crate::db::queries::get_api_key(db, &task.api_key_id).await?;
    let keyring = KeyringManager::new(secrets_dir);
    let key = keyring.get(&api_key_row.keyring_key)?;
    let client = create_http_client();

    app.emit("task:updated", serde_json::json!({
        "task_id": task.id, "status": "running", "progress": 0.1,
        "message": "正在提升画质..."
    })).ok();

    let result = replicate::upscale_image(&client, &key, &params, assets_dir, &task.id).await?;
    let asset_ids = save_assets(db, task, &[result.local_path], "image", result.cost_usd).await?;
    Ok(asset_ids)
}

// ── Lip Sync ──────────────────────────────────────────────────────────────────

async fn dispatch_lipsync(
    db: &SqlitePool,
    app: &tauri::AppHandle,
    task: &Task,
    assets_dir: &PathBuf,
    secrets_dir: &PathBuf,
) -> crate::error::Result<Vec<String>> {
    use tauri::Emitter;

    let params: heygen::LipSyncRequest = serde_json::from_str(&task.input_params)
        .map_err(|e| crate::error::AppError::Validation(format!("Invalid params: {e}")))?;

    let (key, provider) = get_key_and_provider(db, task, secrets_dir).await?;
    let client = create_http_client();

    app.emit("task:updated", serde_json::json!({
        "task_id": task.id, "status": "running", "progress": 0.1,
        "message": "上传文件中..."
    })).ok();

    let result = heygen::submit_lipsync(&client, &provider.base_url, &key, &params, assets_dir, &task.id).await?;
    let asset_ids = save_assets(db, task, &[result.local_path], "video", result.cost_usd).await?;
    Ok(asset_ids)
}

// ── Video Translate ───────────────────────────────────────────────────────────

async fn dispatch_translate(
    db: &SqlitePool,
    app: &tauri::AppHandle,
    task: &Task,
    assets_dir: &PathBuf,
    secrets_dir: &PathBuf,
) -> crate::error::Result<Vec<String>> {
    use tauri::Emitter;

    #[derive(serde::Deserialize)]
    struct TranslateParams {
        #[serde(flatten)]
        req: translate::VideoTranslateRequest,
        openai_key_id: String,
        deepl_key_id: String,
        elevenlabs_key_id: Option<String>,
    }

    let params: TranslateParams = serde_json::from_str(&task.input_params)
        .map_err(|e| crate::error::AppError::Validation(format!("Invalid params: {e}")))?;

    let keyring = KeyringManager::new(secrets_dir);

    let openai_row = crate::db::queries::get_api_key(db, &params.openai_key_id).await?;
    let openai_key = keyring.get(&openai_row.keyring_key)?;

    let deepl_row = crate::db::queries::get_api_key(db, &params.deepl_key_id).await?;
    let deepl_key = keyring.get(&deepl_row.keyring_key)?;

    let el_key: Option<String> = if let Some(el_id) = &params.elevenlabs_key_id {
        let el_row = crate::db::queries::get_api_key(db, el_id).await?;
        Some(keyring.get(&el_row.keyring_key)?)
    } else {
        None
    };

    let client = create_http_client();

    app.emit("task:updated", serde_json::json!({
        "task_id": task.id, "status": "running", "progress": 0.1,
        "message": "提取音频中..."
    })).ok();

    let result = translate::translate_video(
        &client, &openai_key, &deepl_key, el_key.as_deref(),
        &params.req, assets_dir, &task.id,
    ).await?;

    let mut asset_ids = save_assets(db, task, &[&result.video_path], "video", result.cost_usd).await?;
    if let Some(srt) = &result.subtitle_path {
        let srt_ids = save_assets(db, task, &[srt], "subtitle", None).await?;
        asset_ids.extend(srt_ids);
    }
    Ok(asset_ids)
}

// ── Music ─────────────────────────────────────────────────────────────────────

async fn dispatch_music(
    db: &SqlitePool,
    app: &tauri::AppHandle,
    task: &Task,
    assets_dir: &PathBuf,
    secrets_dir: &PathBuf,
) -> crate::error::Result<Vec<String>> {
    use tauri::Emitter;

    let params: suno::MusicGenRequest = serde_json::from_str(&task.input_params)
        .map_err(|e| crate::error::AppError::Validation(format!("Invalid params: {e}")))?;

    let (key, provider) = get_key_and_provider(db, task, secrets_dir).await?;
    let client = create_http_client();

    app.emit("task:updated", serde_json::json!({
        "task_id": task.id, "status": "running", "progress": 0.1,
        "message": "提交音乐生成任务..."
    })).ok();

    let result = suno::generate_music(&client, &provider.base_url, &key, &params, assets_dir, &task.id).await?;

    app.emit("task:updated", serde_json::json!({
        "task_id": task.id, "status": "running", "progress": 0.9,
        "message": "下载音频..."
    })).ok();

    let asset_ids = save_assets(db, task, &result.local_paths, "audio", result.cost_usd).await?;
    Ok(asset_ids)
}

// ── Subtitle Remove ───────────────────────────────────────────────────────────

async fn dispatch_subtitle_remove(
    db: &SqlitePool,
    app: &tauri::AppHandle,
    task: &Task,
    assets_dir: &PathBuf,
    secrets_dir: &PathBuf,
) -> crate::error::Result<Vec<String>> {
    use tauri::Emitter;

    let mut params: subtitle_remove::SubtitleRemoveRequest = serde_json::from_str(&task.input_params)
        .map_err(|e| crate::error::AppError::Validation(format!("Invalid params: {e}")))?;

    if params.method == "replicate" && params.replicate_api_key.is_none() {
        let api_key_row = crate::db::queries::get_api_key(db, &task.api_key_id).await?;
        let keyring = KeyringManager::new(secrets_dir);
        params.replicate_api_key = Some(keyring.get(&api_key_row.keyring_key)?);
    }

    if params.ffmpeg_path.is_none() {
        if let Ok(Some(p)) = crate::db::queries::get_setting(db, "ffmpeg_path").await {
            if !p.is_empty() {
                params.ffmpeg_path = Some(p);
            }
        }
    }

    let method_label = if params.method == "replicate" { "Replicate 修复中..." } else { "ffmpeg 处理中..." };
    app.emit("task:updated", serde_json::json!({
        "task_id": task.id, "status": "running", "progress": 0.1,
        "message": method_label
    })).ok();

    let client = create_http_client();
    let result = subtitle_remove::remove_subtitles(&client, &params, assets_dir, &task.id).await?;

    app.emit("task:updated", serde_json::json!({
        "task_id": task.id, "status": "running", "progress": 0.95,
        "message": "保存结果..."
    })).ok();

    let asset_ids = save_assets(db, task, &[&result.local_path], "video", result.cost_usd).await?;
    Ok(asset_ids)
}
