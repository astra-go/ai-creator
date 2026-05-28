use tauri::State;
use crate::AppState;
use crate::db::{models::*, queries};
use crate::error::{AppError, Result};

#[tauri::command]
pub async fn submit_task(
    state: State<'_, AppState>,
    module: String,
    provider_id: String,
    api_key_id: String,
    params: serde_json::Value,
) -> Result<Task> {
    let api_key = queries::get_api_key(&state.db, &api_key_id).await?;
    if !api_key.is_valid {
        return Err(AppError::Validation("API Key 无效，请重新验证".to_string()));
    }

    let now = chrono::Utc::now().to_rfc3339();
    let task = Task {
        id: uuid::Uuid::new_v4().to_string(),
        module,
        provider_id,
        api_key_id,
        status: "pending".to_string(),
        input_params: params.to_string(),
        remote_job_id: None,
        error_message: None,
        cost_tokens: None,
        cost_usd: None,
        retry_count: 0,
        max_retries: 3,
        progress: 0.0,
        progress_message: None,
        started_at: None,
        completed_at: None,
        created_at: now,
    };

    queries::insert_task(&state.db, &task).await?;
    state.task_sender.send(task.clone()).await
        .map_err(|e| AppError::Task(e.to_string()))?;

    Ok(task)
}

#[tauri::command]
pub async fn get_task(state: State<'_, AppState>, id: String) -> Result<Task> {
    queries::get_task(&state.db, &id).await
}

#[tauri::command]
pub async fn list_tasks(
    state: State<'_, AppState>,
    module: Option<String>,
    status: Option<String>,
    page: u32,
    page_size: u32,
) -> Result<PagedResult<Task>> {
    let (items, total) = queries::list_tasks_paged(
        &state.db, module, status, page, page_size,
    ).await?;
    Ok(PagedResult { items, total, page, page_size })
}

#[tauri::command]
pub async fn cancel_task(state: State<'_, AppState>, id: String) -> Result<()> {
    let mut task = queries::get_task(&state.db, &id).await?;
    if task.status != "pending" && task.status != "running" {
        return Err(AppError::Task("任务已完成或失败，无法取消".to_string()));
    }
    task.status = "cancelled".to_string();
    task.completed_at = Some(chrono::Utc::now().to_rfc3339());
    queries::update_task(&state.db, &task).await
}

#[tauri::command]
pub async fn retry_task(state: State<'_, AppState>, id: String) -> Result<Task> {
    let mut task = queries::get_task(&state.db, &id).await?;
    if task.status != "failed" {
        return Err(AppError::Task("任务未失败，无法重试".to_string()));
    }
    if task.retry_count >= task.max_retries {
        return Err(AppError::Task("已达到最大重试次数".to_string()));
    }
    task.status = "pending".to_string();
    task.retry_count += 1;
    task.error_message = None;
    task.started_at = None;
    task.completed_at = None;
    queries::update_task(&state.db, &task).await?;
    state.task_sender.send(task.clone()).await
        .map_err(|e| AppError::Task(e.to_string()))?;
    Ok(task)
}
