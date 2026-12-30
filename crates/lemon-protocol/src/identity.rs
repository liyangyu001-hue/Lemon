use std::fs;
use std::path::Path;

use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use rand::rngs::OsRng;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;

pub const REPLAY_WINDOW_SECONDS: i64 = 60;

#[derive(Debug, Error)]
pub enum IdentityError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Invalid hex encoding: {0}")]
    Hex(#[from] hex::FromHexError),
    #[error("Invalid Ed25519 key length: expected {expected}, got {got}")]
    InvalidKeyLength { expected: usize, got: usize },
    #[error("Invalid Ed25519 public key: {0}")]
    InvalidPublicKey(String),
    #[error("Invalid Ed25519 signature: {0}")]
    InvalidSignature(String),
    #[error("Timestamp outside replay window (±{REPLAY_WINDOW_SECONDS}s)")]
    ReplayWindowExpired,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedIdentity {
    device_id: String,
    secret_key_hex: String,
    public_key_hex: String,
    #[serde(default)]
    session_token: Option<String>,
    #[serde(default)]
    master_url: Option<String>,
    #[serde(default)]
    master_device_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct DeviceIdentity {
    pub device_id: String,
    signing_key: SigningKey,
    pub public_key_hex: String,
    pub session_token: Option<String>,
    pub master_url: Option<String>,
    pub master_device_id: Option<String>,
}

/// Computes deterministic Syncthing-inspired SHA-256 Device ID: `LMN-XXXX-XXXX-XXXX-XXXX`.
pub fn format_device_id(public_key_bytes: &[u8]) -> String {
    let digest = Sha256::digest(public_key_bytes);
    let hex_str = hex::encode_upper(digest);
    format!(
        "LMN-{}-{}-{}-{}",
        &hex_str[0..4],
        &hex_str[4..8],
        &hex_str[8..12],
        &hex_str[12..16]
    )
}

impl DeviceIdentity {
    pub fn generate() -> Self {
        let mut rng = OsRng;
        let signing_key = SigningKey::generate(&mut rng);
        let verifying_key = signing_key.verifying_key();
        let pub_bytes = verifying_key.to_bytes();
        Self {
            device_id: format_device_id(&pub_bytes),
            signing_key,
            public_key_hex: hex::encode(pub_bytes),
            session_token: None,
            master_url: None,
            master_device_id: None,
        }
    }

    pub fn load_or_create(path: &Path) -> Result<Self, IdentityError> {
        if path.exists() {
            let raw = fs::read_to_string(path)?;
            let parsed: PersistedIdentity = serde_json::from_str(&raw)?;
            let secret_bytes = hex::decode(&parsed.secret_key_hex)?;
            if secret_bytes.len() != 32 {
                return Err(IdentityError::InvalidKeyLength {
                    expected: 32,
                    got: secret_bytes.len(),
                });
            }
            let mut key_arr = [0u8; 32];
            key_arr.copy_from_slice(&secret_bytes);
            let signing_key = SigningKey::from_bytes(&key_arr);
            let verifying_key = signing_key.verifying_key();
            let pub_bytes = verifying_key.to_bytes();
            let computed_id = format_device_id(&pub_bytes);
            return Ok(Self {
                device_id: computed_id,
                signing_key,
                public_key_hex: hex::encode(pub_bytes),
                session_token: parsed.session_token,
                master_url: parsed.master_url,
                master_device_id: parsed.master_device_id,
            });
        }
        let id = Self::generate();
        id.save(path)?;
        Ok(id)
    }

    pub fn save(&self, path: &Path) -> Result<(), IdentityError> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let data = PersistedIdentity {
            device_id: self.device_id.clone(),
            secret_key_hex: hex::encode(self.signing_key.to_bytes()),
            public_key_hex: self.public_key_hex.clone(),
            session_token: self.session_token.clone(),
            master_url: self.master_url.clone(),
            master_device_id: self.master_device_id.clone(),
        };
        let json = serde_json::to_string_pretty(&data)?;
        fs::write(path, json)?;
        Ok(())
    }

    pub fn sign_payload(&self, payload: &[u8]) -> String {
        let sig: Signature = self.signing_key.sign(payload);
        hex::encode(sig.to_bytes())
    }

    pub fn verify_signature(
        public_key_hex: &str,
        payload: &[u8],
        signature_hex: &str,
    ) -> Result<(), IdentityError> {
        let pub_bytes = hex::decode(public_key_hex.trim())?;
        if pub_bytes.len() != 32 {
            return Err(IdentityError::InvalidKeyLength {
                expected: 32,
                got: pub_bytes.len(),
            });
        }
        let mut pub_arr = [0u8; 32];
        pub_arr.copy_from_slice(&pub_bytes);
        let verifying_key = VerifyingKey::from_bytes(&pub_arr)
            .map_err(|e| IdentityError::InvalidPublicKey(e.to_string()))?;

        let sig_bytes = hex::decode(signature_hex.trim())?;
        if sig_bytes.len() != 64 {
            return Err(IdentityError::InvalidKeyLength {
                expected: 64,
                got: sig_bytes.len(),
            });
        }
        let mut sig_arr = [0u8; 64];
        sig_arr.copy_from_slice(&sig_bytes);
        let sig = Signature::from_bytes(&sig_arr);

        verifying_key
            .verify(payload, &sig)
            .map_err(|e| IdentityError::InvalidSignature(e.to_string()))
    }

    pub fn check_timestamp_fresh(unix_secs: i64, now_unix_secs: i64) -> Result<(), IdentityError> {
        if (now_unix_secs - unix_secs).abs() > REPLAY_WINDOW_SECONDS {
            return Err(IdentityError::ReplayWindowExpired);
        }
        Ok(())
    }
}

pub fn hash_secret_hex(secret: &str) -> String {
    let digest = Sha256::digest(secret.as_bytes());
    hex::encode(digest)
}

pub fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_sign_and_verify_roundtrip() {
        let id = DeviceIdentity::generate();
        assert!(id.device_id.starts_with("LMN-"));
        assert_eq!(id.device_id.len(), 23);

        let payload = b"lemon-pair:123456:1700000000";
        let sig = id.sign_payload(payload);
        assert!(DeviceIdentity::verify_signature(&id.public_key_hex, payload, &sig).is_ok());
        assert!(
            DeviceIdentity::verify_signature(&id.public_key_hex, b"tampered", &sig).is_err()
        );
    }

    #[test]
    fn replay_window_check() {
        assert!(DeviceIdentity::check_timestamp_fresh(1000, 1030).is_ok());
        assert!(DeviceIdentity::check_timestamp_fresh(1000, 1061).is_err());
        assert!(DeviceIdentity::check_timestamp_fresh(1000, 939).is_err());
    }

    #[test]
    fn constant_time_equality() {
        assert!(constant_time_eq("abc123", "abc123"));
        assert!(!constant_time_eq("abc123", "abc124"));
        assert!(!constant_time_eq("abc", "abcd"));
    }
}
