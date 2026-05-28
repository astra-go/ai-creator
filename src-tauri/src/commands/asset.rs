use tauri::State;
use crate::AppState;
use crate::db::{models::Asset, queries};
use crate::error::Result;

#[tauri::command]
pub async fn list_assets(
    state: State<'_, AppState>,
    task_id: Option<String>,
    asset_type: Option<String>,
) -> Result<Vec<Asset>> {
    queries::list_assets(&state.db, task_id, asset_type).await
}

#[tauri::command]
pub async fn delete_asset(state: State<'_, AppState>, id: String) -> Result<()> {
    let asset = queries::get_asset(&state.db, &id).await?;
    if std::path::Path::new(&asset.local_path).exists() {
        tokio::fs::remove_file(&asset.local_path).await?;
    }
    if let Some(thumb) = &asset.thumbnail_path {
        if std::path::Path::new(thumb).exists() {
            tokio::fs::remove_file(thumb).await?;
        }
    }
    queries::delete_asset(&state.db, &id).await
}

#[tauri::command]
pub async fn export_asset(
    state: State<'_, AppState>,
    id: String,
    dest_path: String,
) -> Result<()> {
    let asset = queries::get_asset(&state.db, &id).await?;
    tokio::fs::copy(&asset.local_path, &dest_path).await?;
    Ok(())
}
