use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::identity::{format_device_id, DeviceIdentity};

pub const PIN_TTL_SECONDS: i64 = 300;
pub const PIN_MAX_ATTEMPTS: i64 = 5;

#[derive(Debug, Error)]
pub enum PairingVerifyError {
    #[error("Invalid 6-digit PIN format")]
    InvalidPinFormat,
    #[error("PIN not found or expired")]
    PinExpired,
    #[error("PIN locked due to too many failed attempts")]
    PinLocked,
    #[error("PIN mismatch")]
    PinMismatch,
    #[error("Device ID does not match public key")]
    DeviceIdMismatch,
    #[error("Signature verification failed: {0}")]
    SignatureFailed(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairPinResponse {
    pub pin: String,
    pub expires_at: String,
    pub ttl_seconds: i64,
    pub master_device_id: String,
    pub command_hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairRequest {
    pub pin: String,
    pub device_id: String,
    pub public_key_hex: String,
    pub name: String,
    pub os: String,
    #[serde(default)]
    pub gpu_name: String,
    pub timestamp: i64,
    pub signature_hex: String,
}

impl PairRequest {
    pub fn canonical_payload(
        pin: &str,
        device_id: &str,
        name: &str,
        timestamp: i64,
    ) -> Vec<u8> {
        format!("lemon-pair-v1|{}|{}|{}|{}", pin.trim(), device_id.trim(), name.trim(), timestamp)
            .into_bytes()
    }

    pub fn verify_self(&self, now_unix_secs: i64) -> Result<(), PairingVerifyError> {
        if !is_valid_pin_format(&self.pin) {
            return Err(PairingVerifyError::InvalidPinFormat);
        }
        let pub_bytes = hex::decode(self.public_key_hex.trim())
            .map_err(|e| PairingVerifyError::SignatureFailed(e.to_string()))?;
        let computed = format_device_id(&pub_bytes);
        if computed != self.device_id.trim() {
            return Err(PairingVerifyError::DeviceIdMismatch);
        }
        DeviceIdentity::check_timestamp_fresh(self.timestamp, now_unix_secs)
            .map_err(|e| PairingVerifyError::SignatureFailed(e.to_string()))?;
        let payload = Self::canonical_payload(&self.pin, &self.device_id, &self.name, self.timestamp);
        DeviceIdentity::verify_signature(&self.public_key_hex, &payload, &self.signature_hex)
            .map_err(|e| PairingVerifyError::SignatureFailed(e.to_string()))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairResponse {
    pub device_id: String,
    pub session_token: String,
    pub master_device_id: String,
    pub master_public_key_hex: String,
    pub protocol_version: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedDevicePublic {
    pub device_id: String,
    pub name: String,
    pub os: String,
    pub gpu_name: String,
    pub public_key_hex: String,
    pub paired_at: String,
    pub last_seen: String,
    pub revoked: bool,
    pub online: bool,
}

pub fn generate_six_digit_pin() -> String {
    let mut rng = OsRng;
    let n = rng.next_u32() % 1_000_000;
    format!("{:06}", n)
}

pub fn generate_session_token() -> String {
    let mut buf = [0u8; 32];
    OsRng.fill_bytes(&mut buf);
    format!("lmn_{}", hex::encode(buf))
}

pub fn is_valid_pin_format(pin: &str) -> bool {
    let trimmed = pin.trim();
    trimmed.len() == 6 && trimmed.bytes().all(|b| b.is_ascii_digit())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pin_format_and_signed_pair_request() {
        let pin = generate_six_digit_pin();
        assert!(is_valid_pin_format(&pin));
        assert!(!is_valid_pin_format("12345"));
        assert!(!is_valid_pin_format("12a456"));

        let id = DeviceIdentity::generate();
        let now = 1_750_000_000;
        let payload = PairRequest::canonical_payload(&pin, &id.device_id, "RTX-Node", now);
        let sig = id.sign_payload(&payload);
        let req = PairRequest {
            pin,
            device_id: id.device_id.clone(),
            public_key_hex: id.public_key_hex.clone(),
            name: "RTX-Node".to_string(),
            os: "windows".to_string(),
            gpu_name: "RTX 3090".to_string(),
            timestamp: now,
            signature_hex: sig,
        };
        assert!(req.verify_self(now + 5).is_ok());
        assert!(req.verify_self(now + 120).is_err());

        let mut bad = req.clone();
        bad.name = "Evil-Node".to_string();
        assert!(bad.verify_self(now + 5).is_err());
    }
}
