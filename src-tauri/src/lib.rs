mod db;
mod error;
mod keyring;
mod providers;
mod tasks;
mod commands;

use sqlx::SqlitePool;
use tokio::sync::mpsc;
use db::models::Task;
use tauri::Manager;

pub struct AppState {
    pub db: SqlitePool,
    pub task_sender: mpsc::Sender<Task>,
    pub assets_dir: std::sync::Arc<tokio::sync::Mutex<std::path::PathBuf>>,
    pub secrets_dir: std::path::PathBuf,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Failed to get app data dir: {e}"))?;
            std::fs::create_dir_all(&data_dir)
                .map_err(|e| format!("Failed to create data dir: {e}"))?;

            let default_assets_dir = data_dir.join("assets");
            std::fs::create_dir_all(&default_assets_dir)
                .map_err(|e| format!("Failed to create assets dir: {e}"))?;

            let db_path = data_dir.join("ai-creator.db");
            let db_url = format!("sqlite:{}", db_path.display());

            let app_handle = app.handle().clone();

            tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(|e| format!("Failed to build runtime: {e}"))?
                .block_on(async move {
                    let pool = db::pool::init_db(&db_url).await
                        .map_err(|e| format!("Failed to initialize database: {e}"))?;

                    // Use custom assets_dir from settings if configured
                    let assets_dir = match db::queries::get_setting(&pool, "assets_dir").await {
                        Ok(Some(p)) if !p.is_empty() => {
                            let custom = std::path::PathBuf::from(&p);
                            if let Err(e) = std::fs::create_dir_all(&custom) {
                                log::warn!("Custom assets_dir '{p}' not accessible ({e}), using default");
                                default_assets_dir.clone()
                            } else {
                                custom
                            }
                        }
                        _ => default_assets_dir.clone(),
                    };

                    let assets_dir_shared = std::sync::Arc::new(tokio::sync::Mutex::new(assets_dir));

                    let (sender, receiver) = mpsc::channel::<Task>(100);

                    let pool_clone = pool.clone();
                    let handle_clone = app_handle.clone();
                    let assets_dir_task = assets_dir_shared.clone();
                    let secrets_dir_task = data_dir.clone();
                    tauri::async_runtime::spawn(async move {
                        tasks::queue::start_consumer(receiver, pool_clone, handle_clone, assets_dir_task, secrets_dir_task).await;
                    });

                    app_handle.manage(AppState {
                        db: pool,
                        task_sender: sender,
                        assets_dir: assets_dir_shared,
                        secrets_dir: data_dir.clone(),
                    });

                    Ok::<(), String>(())
                })?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::provider::list_providers,
            commands::provider::create_provider,
            commands::provider::update_provider,
            commands::provider::delete_provider,
            commands::provider::save_api_key,
            commands::provider::list_api_keys,
            commands::provider::update_api_key,
            commands::provider::delete_api_key,
            commands::provider::verify_api_key,
            commands::task::submit_task,
            commands::task::get_task,
            commands::task::list_tasks,
            commands::task::cancel_task,
            commands::task::retry_task,
            commands::asset::list_assets,
            commands::asset::delete_asset,
            commands::asset::export_asset,
            commands::settings::get_setting,
            commands::settings::set_setting,
            commands::settings::get_stats,
            commands::settings::get_assets_dir,
            commands::settings::set_assets_dir,
            commands::audio::list_voices,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

