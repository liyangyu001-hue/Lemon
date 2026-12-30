use std::collections::HashMap;

use serde::{Deserialize, Serialize};

pub const MDNS_SERVICE_TYPE: &str = "_lemon._tcp.local.";

/// Untrusted LAN discovery hint published via mDNS/DNS-SD.
/// Never carries tokens, API keys, or secrets — only minimal public metadata.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredPeer {
    pub device_id: String,
    pub name: String,
    pub role: String, // "master" | "worker"
    pub host: String,
    pub port: u16,
    pub url: String,
    pub app_version: String,
    pub protocol_version: u32,
    pub last_seen: String,
}

pub fn build_txt_properties(
    device_id: &str,
    name: &str,
    role: &str,
    app_version: &str,
) -> HashMap<String, String> {
    let mut props = HashMap::new();
    props.insert("v".to_string(), "1".to_string());
    props.insert("app".to_string(), app_version.to_string());
    props.insert("id".to_string(), device_id.to_string());
    props.insert("name".to_string(), name.chars().take(48).collect());
    props.insert("role".to_string(), role.to_string());
    props
}

pub fn parse_txt_peer(
    props: &HashMap<String, String>,
    host: String,
    port: u16,
    now_iso: String,
) -> Option<DiscoveredPeer> {
    let device_id = props.get("id")?.trim().to_string();
    if device_id.is_empty() {
        return None;
    }
    let name = props
        .get("name")
        .cloned()
        .unwrap_or_else(|| host.clone());
    let role = props
        .get("role")
        .cloned()
        .unwrap_or_else(|| "master".to_string());
    let app_version = props
        .get("app")
        .cloned()
        .unwrap_or_else(|| "0.2.0".to_string());
    let protocol_version = props
        .get("v")
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(1);
    Some(DiscoveredPeer {
        device_id,
        name,
        role,
        url: format!("http://{}:{}", host, port),
        host,
        port,
        app_version,
        protocol_version,
        last_seen: now_iso,
    })
}
