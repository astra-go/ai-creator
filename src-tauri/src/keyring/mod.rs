use std::path::{Path, PathBuf};
use aes_gcm::{Aes256Gcm, Key, Nonce, aead::{Aead, KeyInit, OsRng, rand_core::RngCore}};
use argon2::{Argon2, Params};
use crate::error::{AppError, Result};

// Fixed salt — changing this invalidates all stored secrets
const KDF_SALT: &[u8] = b"ai-creator-v1-kdf-salt-2024";

pub struct KeyringManager {
    store_dir: PathBuf,
}

impl KeyringManager {
    pub fn new(store_dir: &Path) -> Self {
        let dir = store_dir.join("secrets");
        std::fs::create_dir_all(&dir).ok();
        Self { store_dir: dir }
    }

    fn derive_key() -> Result<[u8; 32]> {
        let mut key = [0u8; 32];
        Argon2::new(
            argon2::Algorithm::Argon2id,
            argon2::Version::V0x13,
            Params::new(65536, 2, 1, Some(32)).map_err(|e| AppError::Keyring(e.to_string()))?,
        )
        .hash_password_into(b"ai-creator-local", KDF_SALT, &mut key)
        .map_err(|e| AppError::Keyring(e.to_string()))?;
        Ok(key)
    }

    fn slot_path(&self, key_id: &str) -> PathBuf {
        // Use a hex-encoded hash of key_id as filename to avoid path traversal
        let hash = {
            let mut h: u64 = 0xcbf29ce484222325;
            for b in key_id.bytes() {
                h ^= b as u64;
                h = h.wrapping_mul(0x100000001b3);
            }
            format!("{h:016x}")
        };
        self.store_dir.join(format!("{hash}.enc"))
    }

    pub fn save(&self, key_id: &str, secret: &str) -> Result<()> {
        let raw_key = Self::derive_key()?;
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&raw_key));

        let mut nonce_bytes = [0u8; 12];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);

        let ciphertext = cipher
            .encrypt(nonce, secret.as_bytes())
            .map_err(|e| AppError::Keyring(e.to_string()))?;

        // Format: 12-byte nonce || ciphertext, base64-encoded
        let mut blob = nonce_bytes.to_vec();
        blob.extend_from_slice(&ciphertext);
        let encoded = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &blob);

        std::fs::write(self.slot_path(key_id), encoded).map_err(AppError::File)
    }

    pub fn get(&self, key_id: &str) -> Result<String> {
        let path = self.slot_path(key_id);
        let encoded = std::fs::read_to_string(&path)
            .map_err(|_| AppError::Keyring("密钥文件不存在，请删除后重新添加此 API Key".to_string()))?;

        let blob = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, encoded.trim())
            .map_err(|e| AppError::Keyring(e.to_string()))?;

        if blob.len() < 12 {
            return Err(AppError::Keyring("Corrupted secret entry".to_string()));
        }

        let raw_key = Self::derive_key()?;
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&raw_key));
        let nonce = Nonce::from_slice(&blob[..12]);

        let plaintext = cipher
            .decrypt(nonce, &blob[12..])
            .map_err(|e| AppError::Keyring(e.to_string()))?;

        String::from_utf8(plaintext).map_err(|e| AppError::Keyring(e.to_string()))
    }

    pub fn delete(&self, key_id: &str) -> Result<()> {
        let path = self.slot_path(key_id);
        if path.exists() {
            std::fs::remove_file(path).map_err(AppError::File)?;
        }
        Ok(())
    }
}
