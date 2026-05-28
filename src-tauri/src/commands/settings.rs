use tauri::State;
use crate::AppState;
use crate::db::queries;
use crate::error::Result;

#[tauri::command]
pub async fn get_setting(state: State<'_, AppState>, key: String) -> Result<Option<String>> {
    queries::get_setting(&state.db, &key).await
}

#[tauri::command]
pub async fn set_setting(
    state: State<'_, AppState>,
    key: String,
    value: String,
) -> Result<()> {
    queries::set_setting(&state.db, &key, &value).await
}

#[tauri::command]
pub async fn get_assets_dir(state: State<'_, AppState>) -> Result<String> {
    let dir = state.assets_dir.lock().await;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn set_assets_dir(
    state: State<'_, AppState>,
    path: String,
) -> Result<()> {
    let new_path = std::path::PathBuf::from(&path);
    tokio::fs::create_dir_all(&new_path).await
        .map_err(crate::error::AppError::File)?;

    // Persist to DB so it survives restarts
    queries::set_setting(&state.db, "assets_dir", &path).await?;

    // Update the live shared reference — new tasks use this immediately
    let mut dir = state.assets_dir.lock().await;
    *dir = new_path;

    Ok(())
}

#[derive(serde::Serialize)]
pub struct UsageStats {
    pub total_tasks: i64,
    pub success_tasks: i64,
    pub failed_tasks: i64,
    pub total_cost_usd: f64,
    pub total_tokens: i64,
    pub by_module: Vec<ModuleStat>,
}

#[derive(serde::Serialize)]
pub struct ModuleStat {
    pub module: String,
    pub count: i64,
    pub cost_usd: f64,
}

#[tauri::command]
pub async fn get_stats(state: State<'_, AppState>) -> Result<UsageStats> {
    let pool = &state.db;

    let (total_tasks,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM tasks")
        .fetch_one(pool).await?;
    let (success_tasks,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM tasks WHERE status='success'")
        .fetch_one(pool).await?;
    let (failed_tasks,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM tasks WHERE status='failed'")
        .fetch_one(pool).await?;
    let (total_cost_usd,): (f64,) = sqlx::query_as("SELECT COALESCE(SUM(cost_usd), 0.0) FROM tasks")
        .fetch_one(pool).await?;
    let (total_tokens,): (i64,) = sqlx::query_as("SELECT COALESCE(SUM(cost_tokens), 0) FROM tasks")
        .fetch_one(pool).await?;

    let rows: Vec<(String, i64, f64)> = sqlx::query_as(
        "SELECT module, COUNT(*) as count, COALESCE(SUM(cost_usd), 0.0) as cost
         FROM tasks WHERE status='success' GROUP BY module ORDER BY count DESC"
    ).fetch_all(pool).await?;

    let by_module = rows.into_iter().map(|(module, count, cost_usd)| ModuleStat {
        module, count, cost_usd,
    }).collect();

    Ok(UsageStats {
        total_tasks,
        success_tasks,
        failed_tasks,
        total_cost_usd,
        total_tokens,
        by_module,
    })
}
