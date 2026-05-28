use std::path::PathBuf;
use tauri::State;
use crate::AppState;
use crate::db::{models::*, queries};
use crate::keyring::KeyringManager;
use crate::providers::create_http_client;
use crate::error::Result;

#[tauri::command]
pub async fn list_providers(state: State<'_, AppState>) -> Result<Vec<Provider>> {
    queries::list_providers(&state.db).await
}

#[tauri::command]
pub async fn create_provider(
    state: State<'_, AppState>,
    name: String,
    base_url: String,
    auth_type: Option<String>,
    config: Option<String>,
) -> Result<Provider> {
    let name = name.trim().to_string();
    let base_url = base_url.trim().trim_end_matches('/').to_string();
    if name.is_empty() || base_url.is_empty() {
        return Err(crate::error::AppError::Validation("名称和 Base URL 不能为空".to_string()));
    }
    let now = chrono::Utc::now().to_rfc3339();
    let raw_id = name.to_lowercase().replace(' ', "-");
    let base_id: String = raw_id.chars().filter(|c| c.is_alphanumeric() || *c == '-').collect();
    let suffix = &uuid::Uuid::new_v4().to_string()[..8];
    let id = format!("custom-{base_id}-{suffix}");

    let provider = Provider {
        id,
        name,
        base_url,
        auth_type: auth_type.unwrap_or_else(|| "Bearer".to_string()),
        status: "active".to_string(),
        config,
        is_builtin: false,
        created_at: now.clone(),
        updated_at: now,
    };
    queries::insert_provider(&state.db, &provider).await?;
    Ok(provider)
}

#[tauri::command]
pub async fn update_provider(
    state: State<'_, AppState>,
    id: String,
    name: String,
    base_url: String,
    auth_type: Option<String>,
    config: Option<String>,
) -> Result<Provider> {
    let mut provider = queries::get_provider(&state.db, &id).await?;
    if provider.is_builtin {
        return Err(crate::error::AppError::Validation("内置服务商不可修改".to_string()));
    }
    let name = name.trim().to_string();
    let base_url = base_url.trim().trim_end_matches('/').to_string();
    if name.is_empty() || base_url.is_empty() {
        return Err(crate::error::AppError::Validation("名称和 Base URL 不能为空".to_string()));
    }
    provider.name = name;
    provider.base_url = base_url;
    if let Some(at) = auth_type { provider.auth_type = at; }
    provider.config = config;
    provider.updated_at = chrono::Utc::now().to_rfc3339();
    queries::update_provider(&state.db, &provider).await?;
    Ok(provider)
}

#[tauri::command]
pub async fn delete_provider(state: State<'_, AppState>, id: String) -> Result<()> {
    queries::delete_provider(&state.db, &id).await
}

#[tauri::command]
pub async fn save_api_key(
    state: State<'_, AppState>,
    provider_id: String,
    alias: String,
    key: String,
) -> Result<ApiKey> {
    queries::get_provider(&state.db, &provider_id).await?;

    let keyring_key = format!("{}:{}", provider_id, uuid::Uuid::new_v4());
    let keyring = KeyringManager::new(&state.secrets_dir);
    keyring.save(&keyring_key, &key)?;

    let now = chrono::Utc::now().to_rfc3339();
    let api_key = ApiKey {
        id: uuid::Uuid::new_v4().to_string(),
        provider_id: provider_id.clone(),
        alias,
        keyring_key: keyring_key.clone(),
        balance_cache: None,
        last_checked_at: None,
        is_valid: false,
        last_error: None,
        created_at: now,
    };

    queries::insert_api_key(&state.db, &api_key).await?;

    let db = state.db.clone();
    let secrets_dir = state.secrets_dir.clone();
    let key_id = api_key.id.clone();
    tokio::spawn(async move {
        let _ = verify_key_internal(&db, &key_id, &secrets_dir).await;
    });

    Ok(api_key)
}

#[tauri::command]
pub async fn list_api_keys(
    state: State<'_, AppState>,
    provider_id: Option<String>,
) -> Result<Vec<ApiKey>> {
    queries::list_api_keys(&state.db, provider_id).await
}

#[tauri::command]
pub async fn update_api_key(
    state: State<'_, AppState>,
    id: String,
    alias: String,
    key: Option<String>,
) -> Result<ApiKey> {
    let mut api_key = queries::get_api_key(&state.db, &id).await?;
    let alias = alias.trim().to_string();
    if alias.is_empty() {
        return Err(crate::error::AppError::Validation("别名不能为空".to_string()));
    }
    api_key.alias = alias;

    if let Some(new_key) = key {
        let new_key = new_key.trim().to_string();
        if !new_key.is_empty() {
            let keyring = KeyringManager::new(&state.secrets_dir);
            keyring.save(&api_key.keyring_key, &new_key)?;
            // Reset validity so it gets re-verified
            api_key.is_valid = false;
            api_key.last_error = None;
            api_key.last_checked_at = None;
        }
    }

    queries::update_api_key(&state.db, &api_key).await?;

    if !api_key.is_valid {
        let db = state.db.clone();
        let secrets_dir = state.secrets_dir.clone();
        let key_id = api_key.id.clone();
        tokio::spawn(async move {
            let _ = verify_key_internal(&db, &key_id, &secrets_dir).await;
        });
    }

    Ok(api_key)
}

#[tauri::command]
pub async fn delete_api_key(state: State<'_, AppState>, id: String) -> Result<()> {
    let api_key = queries::get_api_key(&state.db, &id).await?;
    let keyring = KeyringManager::new(&state.secrets_dir);
    let _ = keyring.delete(&api_key.keyring_key);
    queries::delete_api_key(&state.db, &id).await
}

#[tauri::command]
pub async fn verify_api_key(state: State<'_, AppState>, id: String) -> Result<VerifyResult> {
    verify_key_internal(&state.db, &id, &state.secrets_dir).await
}

async fn verify_key_internal(db: &sqlx::SqlitePool, id: &str, secrets_dir: &PathBuf) -> Result<VerifyResult> {
    let mut api_key = queries::get_api_key(db, id).await?;
    let provider = queries::get_provider(db, &api_key.provider_id).await?;

    let keyring = KeyringManager::new(secrets_dir);
    let key = keyring.get(&api_key.keyring_key)?;

    let client = create_http_client();
    let url = format!("{}/v1/models", provider.base_url);

    let now = chrono::Utc::now().to_rfc3339();
    let result = client.get(&url).bearer_auth(&key).send().await;

    match result {
        Ok(resp) if resp.status().is_success() || resp.status() == 404 => {
            // 200 = models endpoint supported; 404 = endpoint not implemented but key accepted
            api_key.is_valid = true;
            api_key.last_error = None;
            api_key.last_checked_at = Some(now);
            queries::update_api_key(db, &api_key).await?;
            Ok(VerifyResult { valid: true, balance: None, error: None })
        }
        Ok(resp) if resp.status() == 401 || resp.status() == 403 => {
            let msg = "API Key 无效或无权限".to_string();
            api_key.is_valid = false;
            api_key.last_error = Some(msg.clone());
            api_key.last_checked_at = Some(now);
            queries::update_api_key(db, &api_key).await?;
            Ok(VerifyResult { valid: false, balance: None, error: Some(msg) })
        }
        Ok(resp) => {
            let msg = format!("HTTP {}", resp.status());
            api_key.is_valid = false;
            api_key.last_error = Some(msg.clone());
            api_key.last_checked_at = Some(now);
            queries::update_api_key(db, &api_key).await?;
            Ok(VerifyResult { valid: false, balance: None, error: Some(msg) })
        }
        Err(e) => {
            let msg = e.to_string();
            api_key.is_valid = false;
            api_key.last_error = Some(msg.clone());
            api_key.last_checked_at = Some(now);
            queries::update_api_key(db, &api_key).await?;
            Ok(VerifyResult { valid: false, balance: None, error: Some(msg) })
        }
    }
}
