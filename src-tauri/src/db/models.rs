use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub auth_type: String,
    pub status: String,
    pub config: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub is_builtin: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct ApiKey {
    pub id: String,
    pub provider_id: String,
    pub alias: String,
    pub keyring_key: String,
    pub balance_cache: Option<f64>,
    pub last_checked_at: Option<String>,
    pub is_valid: bool,
    pub last_error: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Task {
    pub id: String,
    pub module: String,
    pub provider_id: String,
    pub api_key_id: String,
    pub status: String,
    pub input_params: String,
    pub remote_job_id: Option<String>,
    pub error_message: Option<String>,
    pub cost_tokens: Option<i64>,
    pub cost_usd: Option<f64>,
    pub retry_count: i64,
    pub max_retries: i64,
    pub progress: f64,
    pub progress_message: Option<String>,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Asset {
    pub id: String,
    pub task_id: String,
    pub asset_type: String,
    pub local_path: String,
    pub thumbnail_path: Option<String>,
    pub file_size: Option<i64>,
    pub duration_ms: Option<i64>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub metadata: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
#[allow(dead_code)]
pub struct Setting {
    pub key: String,
    pub value: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PagedResult<T> {
    pub items: Vec<T>,
    pub total: i64,
    pub page: u32,
    pub page_size: u32,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct VerifyResult {
    pub valid: bool,
    pub balance: Option<f64>,
    pub error: Option<String>,
}
