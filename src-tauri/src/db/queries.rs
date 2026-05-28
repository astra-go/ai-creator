use sqlx::SqlitePool;
use crate::error::{AppError, Result};
use super::models::*;

pub async fn get_provider(pool: &SqlitePool, id: &str) -> Result<Provider> {
    sqlx::query_as::<_, Provider>("SELECT * FROM providers WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Provider not found: {id}")))
}

pub async fn list_providers(pool: &SqlitePool) -> Result<Vec<Provider>> {
    Ok(sqlx::query_as::<_, Provider>("SELECT * FROM providers WHERE status = 'active' ORDER BY name")
        .fetch_all(pool)
        .await?)
}

pub async fn insert_api_key(pool: &SqlitePool, key: &ApiKey) -> Result<()> {
    sqlx::query(
        "INSERT INTO api_keys (id, provider_id, alias, keyring_key, is_valid, created_at)
         VALUES (?, ?, ?, ?, ?, ?)"
    )
    .bind(&key.id)
    .bind(&key.provider_id)
    .bind(&key.alias)
    .bind(&key.keyring_key)
    .bind(key.is_valid)
    .bind(&key.created_at)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn get_api_key(pool: &SqlitePool, id: &str) -> Result<ApiKey> {
    sqlx::query_as::<_, ApiKey>("SELECT * FROM api_keys WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("ApiKey not found: {id}")))
}

pub async fn list_api_keys(pool: &SqlitePool, provider_id: Option<String>) -> Result<Vec<ApiKey>> {
    if let Some(pid) = provider_id {
        Ok(sqlx::query_as::<_, ApiKey>(
            "SELECT * FROM api_keys WHERE provider_id = ? ORDER BY created_at DESC"
        )
        .bind(pid)
        .fetch_all(pool)
        .await?)
    } else {
        Ok(sqlx::query_as::<_, ApiKey>(
            "SELECT * FROM api_keys ORDER BY created_at DESC"
        )
        .fetch_all(pool)
        .await?)
    }
}

pub async fn update_api_key(pool: &SqlitePool, key: &ApiKey) -> Result<()> {
    sqlx::query(
        "UPDATE api_keys SET alias=?, balance_cache=?, last_checked_at=?, is_valid=?, last_error=?
         WHERE id=?"
    )
    .bind(&key.alias)
    .bind(key.balance_cache)
    .bind(&key.last_checked_at)
    .bind(key.is_valid)
    .bind(&key.last_error)
    .bind(&key.id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn delete_api_key(pool: &SqlitePool, id: &str) -> Result<()> {
    sqlx::query("DELETE FROM api_keys WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn insert_task(pool: &SqlitePool, task: &Task) -> Result<()> {
    sqlx::query(
        "INSERT INTO tasks (id, module, provider_id, api_key_id, status, input_params,
         retry_count, max_retries, progress, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(&task.id)
    .bind(&task.module)
    .bind(&task.provider_id)
    .bind(&task.api_key_id)
    .bind(&task.status)
    .bind(&task.input_params)
    .bind(task.retry_count)
    .bind(task.max_retries)
    .bind(task.progress)
    .bind(&task.created_at)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn get_task(pool: &SqlitePool, id: &str) -> Result<Task> {
    sqlx::query_as::<_, Task>("SELECT * FROM tasks WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Task not found: {id}")))
}

pub async fn update_task(pool: &SqlitePool, task: &Task) -> Result<()> {
    sqlx::query(
        "UPDATE tasks SET status=?, remote_job_id=?, error_message=?, cost_tokens=?,
         cost_usd=?, retry_count=?, progress=?, progress_message=?,
         started_at=?, completed_at=? WHERE id=?"
    )
    .bind(&task.status)
    .bind(&task.remote_job_id)
    .bind(&task.error_message)
    .bind(task.cost_tokens)
    .bind(task.cost_usd)
    .bind(task.retry_count)
    .bind(task.progress)
    .bind(&task.progress_message)
    .bind(&task.started_at)
    .bind(&task.completed_at)
    .bind(&task.id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn list_tasks_paged(
    pool: &SqlitePool,
    module: Option<String>,
    status: Option<String>,
    page: u32,
    page_size: u32,
) -> Result<(Vec<Task>, i64)> {
    let offset = page * page_size;

    let tasks = match (&module, &status) {
        (Some(m), Some(s)) => sqlx::query_as::<_, Task>(
            "SELECT * FROM tasks WHERE module=? AND status=? ORDER BY created_at DESC LIMIT ? OFFSET ?"
        ).bind(m).bind(s).bind(page_size as i64).bind(offset as i64).fetch_all(pool).await?,
        (Some(m), None) => sqlx::query_as::<_, Task>(
            "SELECT * FROM tasks WHERE module=? ORDER BY created_at DESC LIMIT ? OFFSET ?"
        ).bind(m).bind(page_size as i64).bind(offset as i64).fetch_all(pool).await?,
        (None, Some(s)) => sqlx::query_as::<_, Task>(
            "SELECT * FROM tasks WHERE status=? ORDER BY created_at DESC LIMIT ? OFFSET ?"
        ).bind(s).bind(page_size as i64).bind(offset as i64).fetch_all(pool).await?,
        (None, None) => sqlx::query_as::<_, Task>(
            "SELECT * FROM tasks ORDER BY created_at DESC LIMIT ? OFFSET ?"
        ).bind(page_size as i64).bind(offset as i64).fetch_all(pool).await?,
    };

    let (total,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM tasks")
        .fetch_one(pool)
        .await?;

    Ok((tasks, total))
}

pub async fn insert_asset(pool: &SqlitePool, asset: &Asset) -> Result<()> {
    sqlx::query(
        "INSERT INTO assets (id, task_id, asset_type, local_path, thumbnail_path,
         file_size, duration_ms, width, height, metadata, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(&asset.id)
    .bind(&asset.task_id)
    .bind(&asset.asset_type)
    .bind(&asset.local_path)
    .bind(&asset.thumbnail_path)
    .bind(asset.file_size)
    .bind(asset.duration_ms)
    .bind(asset.width)
    .bind(asset.height)
    .bind(&asset.metadata)
    .bind(&asset.created_at)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn get_asset(pool: &SqlitePool, id: &str) -> Result<Asset> {
    sqlx::query_as::<_, Asset>("SELECT * FROM assets WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Asset not found: {id}")))
}

pub async fn list_assets(
    pool: &SqlitePool,
    task_id: Option<String>,
    asset_type: Option<String>,
) -> Result<Vec<Asset>> {
    match (&task_id, &asset_type) {
        (Some(tid), Some(at)) => Ok(sqlx::query_as::<_, Asset>(
            "SELECT * FROM assets WHERE task_id=? AND asset_type=? ORDER BY created_at DESC"
        ).bind(tid).bind(at).fetch_all(pool).await?),
        (Some(tid), None) => Ok(sqlx::query_as::<_, Asset>(
            "SELECT * FROM assets WHERE task_id=? ORDER BY created_at DESC"
        ).bind(tid).fetch_all(pool).await?),
        (None, Some(at)) => Ok(sqlx::query_as::<_, Asset>(
            "SELECT * FROM assets WHERE asset_type=? ORDER BY created_at DESC"
        ).bind(at).fetch_all(pool).await?),
        (None, None) => Ok(sqlx::query_as::<_, Asset>(
            "SELECT * FROM assets ORDER BY created_at DESC"
        ).fetch_all(pool).await?),
    }
}

pub async fn delete_asset(pool: &SqlitePool, id: &str) -> Result<()> {
    sqlx::query("DELETE FROM assets WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn get_setting(pool: &SqlitePool, key: &str) -> Result<Option<String>> {
    let row: Option<(String,)> = sqlx::query_as("SELECT value FROM settings WHERE key = ?")
        .bind(key)
        .fetch_optional(pool)
        .await?;
    Ok(row.map(|(v,)| v))
}

pub async fn set_setting(pool: &SqlitePool, key: &str, value: &str) -> Result<()> {
    sqlx::query(
        "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at"
    )
    .bind(key)
    .bind(value)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn insert_provider(pool: &SqlitePool, provider: &Provider) -> Result<()> {
    sqlx::query(
        "INSERT INTO providers (id, name, base_url, auth_type, status, config, is_builtin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(&provider.id)
    .bind(&provider.name)
    .bind(&provider.base_url)
    .bind(&provider.auth_type)
    .bind(&provider.status)
    .bind(&provider.config)
    .bind(provider.is_builtin)
    .bind(&provider.created_at)
    .bind(&provider.updated_at)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn update_provider(pool: &SqlitePool, provider: &Provider) -> Result<()> {
    sqlx::query(
        "UPDATE providers SET name=?, base_url=?, auth_type=?, status=?, config=?, updated_at=?
         WHERE id=? AND is_builtin=0"
    )
    .bind(&provider.name)
    .bind(&provider.base_url)
    .bind(&provider.auth_type)
    .bind(&provider.status)
    .bind(&provider.config)
    .bind(&provider.updated_at)
    .bind(&provider.id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn delete_provider(pool: &SqlitePool, id: &str) -> Result<()> {
    // Check for associated API keys first
    let (count,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM api_keys WHERE provider_id = ?")
        .bind(id)
        .fetch_one(pool)
        .await?;
    if count > 0 {
        return Err(AppError::Validation(
            format!("无法删除：该服务商下还有 {count} 个 API Key，请先删除")
        ));
    }
    let result = sqlx::query("DELETE FROM providers WHERE id = ? AND is_builtin = 0")
        .bind(id)
        .execute(pool)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::Validation("内置服务商不可删除".to_string()));
    }
    Ok(())
}
