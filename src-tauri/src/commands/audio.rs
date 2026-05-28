use tauri::State;
use crate::AppState;
use crate::db::queries;
use crate::keyring::KeyringManager;
use crate::providers::{create_http_client, elevenlabs};
use crate::error::Result;

#[tauri::command]
pub async fn list_voices(
    state: State<'_, AppState>,
    api_key_id: String,
) -> Result<Vec<elevenlabs::ElevenLabsVoice>> {
    let api_key_row = queries::get_api_key(&state.db, &api_key_id).await?;
    let provider = queries::get_provider(&state.db, &api_key_row.provider_id).await?;
    let keyring = KeyringManager::new(&state.secrets_dir);
    let key = keyring.get(&api_key_row.keyring_key)?;
    let client = create_http_client();
    elevenlabs::list_voices(&client, &provider.base_url, &key).await
}
