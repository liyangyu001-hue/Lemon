use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use lemon_protocol::identity::constant_time_eq;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::state::{AppState, APP_VERSION};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopConfig {
    pub launch_mode: String,
    pub auto_launch: bool,
    pub local_worker_enabled: bool,
    pub worker_name: String,
    pub worker_slots: u32,
    pub worker_tags: Vec<String>,
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            launch_mode: "host".into(),
            auto_launch: false,
            local_worker_enabled: true,
            worker_name: sysinfo::System::host_name().unwrap_or_else(|| "Lemon-PC".into()),
            worker_slots: 4,
            worker_tags: vec![lemon_protocol::types::MachineOs::current().as_str().into(), "lan".into()],
        }
    }
}

fn authorize_desktop(
    state: &AppState,
    addr: &SocketAddr,
    headers: &HeaderMap,
) -> Result<(), Response> {
    if !addr.ip().is_loopback() {
        return Err((StatusCode::FORBIDDEN, Json(json!({ "error": "Desktop bridge is loopback-only" }))).into_response());
    }
    let key = headers
        .get("x-lemon-desktop-key")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if !constant_time_eq(key, &state.desktop_bridge_secret) {
        return Err((StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid desktop bridge key" }))).into_response());
    }
    Ok(())
}

pub async fn get_desktop_info(
    State(state): State<Arc<AppState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if let Err(r) = authorize_desktop(&state, &addr, &headers) {
        return r;
    }
    let net = state.network_info();
    Json(json!({
        "version": APP_VERSION,
        "dataDir": state.data_dir.to_string_lossy(),
        "primaryUrl": net.primary_url,
        "deviceId": state.identity.device_id,
    }))
    .into_response()
}

pub async fn get_desktop_config(
    State(state): State<Arc<AppState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if let Err(r) = authorize_desktop(&state, &addr, &headers) {
        return r;
    }
    let cfg: DesktopConfig = state.db.kv_get("desktop_config").unwrap_or_default();
    Json(cfg).into_response()
}

pub async fn save_desktop_config(
    State(state): State<Arc<AppState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(patch): Json<Value>,
) -> Response {
    if let Err(r) = authorize_desktop(&state, &addr, &headers) {
        return r;
    }
    let mut cfg: DesktopConfig = state.db.kv_get("desktop_config").unwrap_or_default();
    if let Some(v) = patch["autoLaunch"].as_bool() { cfg.auto_launch = v; apply_windows_autolaunch(v); }
    if let Some(v) = patch["localWorkerEnabled"].as_bool() { cfg.local_worker_enabled = v; }
    if let Some(v) = patch["workerName"].as_str() { cfg.worker_name = v.to_string(); }
    if let Some(v) = patch["workerSlots"].as_u64() { cfg.worker_slots = v.clamp(1, 16) as u32; }
    let _ = state.db.kv_set("desktop_config", &cfg);
    Json(cfg).into_response()
}

pub async fn set_desktop_autolaunch(
    State(state): State<Arc<AppState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Err(r) = authorize_desktop(&state, &addr, &headers) {
        return r;
    }
    let enabled = body["enabled"].as_bool().unwrap_or(false);
    let mut cfg: DesktopConfig = state.db.kv_get("desktop_config").unwrap_or_default();
    cfg.auto_launch = enabled;
    let _ = state.db.kv_set("desktop_config", &cfg);
    apply_windows_autolaunch(enabled);
    Json(json!({ "enabled": enabled })).into_response()
}

pub async fn get_desktop_worker_status(
    State(state): State<Arc<AppState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if let Err(r) = authorize_desktop(&state, &addr, &headers) {
        return r;
    }
    let st = state.desktop_worker_status.read().await.clone();
    Json(st).into_response()
}

pub async fn desktop_open_path(
    State(state): State<Arc<AppState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Err(r) = authorize_desktop(&state, &addr, &headers) {
        return r;
    }
    let target = body["targetPath"].as_str().unwrap_or("").trim();
    if target.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "targetPath is empty" }))).into_response();
    }
    let _ = open::that_detached(target);
    Json(json!({ "ok": true })).into_response()
}

#[cfg(windows)]
fn apply_windows_autolaunch(enabled: bool) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let exe = std::env::current_exe().ok();
    if enabled {
        if let Some(p) = exe {
            let val = format!("\"{}\"", p.to_string_lossy());
            let _ = std::process::Command::new("reg")
                .args(["add", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "Lemon", "/t", "REG_SZ", "/d", &val, "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }
    } else {
        let _ = std::process::Command::new("reg")
            .args(["delete", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "Lemon", "/f"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
}

#[cfg(not(windows))]
fn apply_windows_autolaunch(_enabled: bool) {}
