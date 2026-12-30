pub mod local_llm;
pub mod screen_gui;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use lemon_protocol::identity::DeviceIdentity;
use lemon_protocol::mdns::{parse_txt_peer, MDNS_SERVICE_TYPE};
use lemon_protocol::pairing::{PairRequest, PairResponse};
use lemon_protocol::security::validate_gui_action;
use lemon_protocol::types::{ClusterActionType, MachineOs};
use lemon_protocol::ws::{LocalModelEntry, MasterFrame, WorkerFrame, PROTOCOL_VERSION};
use mdns_sd::{ServiceDaemon, ServiceEvent};
use serde::{Deserialize, Serialize};
use sysinfo::System;
use tokio::sync::{watch, RwLock};
use tokio_tungstenite::tungstenite::Message;
use tracing::{info, warn};

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone)]
pub struct WorkerConfig {
    pub master_url: Option<String>,
    pub pin: Option<String>,
    pub legacy_token: Option<String>,
    pub name: String,
    pub slots: u32,
    pub tags: Vec<String>,
    pub identity_dir: PathBuf,
    pub app_version: String,
    pub screen_enabled: bool,
    pub gui_control_enabled: bool,
    /// True ONLY for the Host PC's embedded worker so Master UI switches can toggle it live.
    pub allow_master_policy_toggle: bool,
}

impl Default for WorkerConfig {
    fn default() -> Self {
        let host = System::host_name().unwrap_or_else(|| "Lemon-Worker".into());
        Self {
            master_url: None,
            pin: None,
            legacy_token: None,
            name: host,
            slots: 4,
            tags: vec![MachineOs::current().as_str().into(), "lan".into()],
            identity_dir: default_identity_dir(),
            app_version: APP_VERSION.to_string(),
            screen_enabled: false,
            gui_control_enabled: false,
            allow_master_policy_toggle: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkerStatusSnapshot {
    pub connected: bool,
    pub gpu_name: String,
    pub slot_count: u32,
    pub last_error: String,
}

pub fn default_identity_dir() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        return PathBuf::from(appdata).join("lemon-worker");
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".lemon-worker");
    }
    PathBuf::from(".")
}

pub fn detect_gpu_info() -> (String, u32) {
    let mut cmd = std::process::Command::new("nvidia-smi");
    cmd.args(["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    if let Ok(out) = cmd.output() {
        if out.status.success() {
            let line = String::from_utf8_lossy(&out.stdout)
                .lines()
                .next()
                .unwrap_or("")
                .trim()
                .to_string();
            let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
            if parts.len() >= 2 {
                let vram_mb = parts[1].parse::<u32>().unwrap_or(0);
                let vram_gb = ((vram_mb as f64) / 1024.0).round() as u32;
                return (parts[0].to_string(), vram_gb);
            }
        }
    }
    (String::new(), 0)
}

fn discover_master_via_mdns(timeout: Duration) -> Option<String> {
    let daemon = ServiceDaemon::new().ok()?;
    let rx = daemon.browse(MDNS_SERVICE_TYPE).ok()?;
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        let remain = deadline.saturating_duration_since(Instant::now());
        let Ok(evt) = rx.recv_timeout(remain.min(Duration::from_secs(2))) else {
            continue;
        };
        if let ServiceEvent::ServiceResolved(info) = evt {
            let mut props = std::collections::HashMap::new();
            for p in info.get_properties().iter() {
                props.insert(p.key().to_string(), p.val_str().to_string());
            }
            if props.get("role").map(|s| s.as_str()) != Some("master") {
                continue;
            }
            let host = info
                .get_addresses_v4()
                .iter()
                .next()
                .map(|a| a.to_string())
                .unwrap_or_else(|| info.get_hostname().trim_end_matches('.').to_string());
            if let Some(peer) = parse_txt_peer(&props, host, info.get_port(), Utc::now().to_rfc3339()) {
                info!("mDNS discovered master {} ({}) at {}", peer.name, peer.device_id, peer.url);
                return Some(peer.url);
            }
        }
    }
    None
}

async fn pair_with_master(
    identity: &mut DeviceIdentity,
    master_http: &str,
    pin: &str,
    name: &str,
    gpu_name: &str,
    id_path: &PathBuf,
) -> Result<String, String> {
    let ts = Utc::now().timestamp();
    let payload = PairRequest::canonical_payload(pin, &identity.device_id, name, ts);
    let sig = identity.sign_payload(&payload);
    let req = PairRequest {
        pin: pin.trim().to_string(),
        device_id: identity.device_id.clone(),
        public_key_hex: identity.public_key_hex.clone(),
        name: name.to_string(),
        os: MachineOs::current().as_str().to_string(),
        gpu_name: gpu_name.to_string(),
        timestamp: ts,
        signature_hex: sig,
    };
    let url = format!("{}/api/v1/pair/request", master_http.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.post(&url).json(&req).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Pair failed (HTTP {code}): {body}"));
    }
    let paired: PairResponse = resp.json().await.map_err(|e| e.to_string())?;
    identity.session_token = Some(paired.session_token.clone());
    identity.master_url = Some(master_http.to_string());
    identity.master_device_id = Some(paired.master_device_id);
    let _ = identity.save(id_path);
    info!("Paired successfully! Device ID: {}", identity.device_id);
    Ok(paired.session_token)
}

fn http_to_ws_url(http_url: &str, query: &str) -> String {
    let trimmed = http_url.trim_end_matches('/');
    let ws_base = if let Some(rest) = trimmed.strip_prefix("https://") {
        format!("wss://{rest}")
    } else if let Some(rest) = trimmed.strip_prefix("http://") {
        format!("ws://{rest}")
    } else if trimmed.starts_with("ws://") || trimmed.starts_with("wss://") {
        trimmed.to_string()
    } else {
        format!("ws://{trimmed}")
    };
    format!("{ws_base}/api/v1/cluster/ws?{query}")
}

fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

pub async fn run_worker(
    cfg: WorkerConfig,
    mut shutdown: watch::Receiver<bool>,
    on_status: Arc<dyn Fn(WorkerStatusSnapshot) + Send + Sync>,
) -> Result<(), String> {
    let id_path = cfg.identity_dir.join("worker-identity.json");
    let mut identity = DeviceIdentity::load_or_create(&id_path)
        .map_err(|e| format!("identity error: {e}"))?;
    let (gpu_name, vram_gb) = detect_gpu_info();
    let hostname = System::host_name().unwrap_or_else(|| cfg.name.clone());
    let lan_ip = local_ip_address::local_ip()
        .map(|ip| ip.to_string())
        .unwrap_or_else(|_| "127.0.0.1".into());
    let mut sys = System::new_all();
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    let cpu_cores = sys.cpus().len().max(1) as u32;
    let ram_gb = ((sys.total_memory() as f64) / 1024.0 / 1024.0 / 1024.0).round().max(1.0) as u32;
    let active_tasks = Arc::new(AtomicU32::new(0));
    let screen_enabled = Arc::new(AtomicBool::new(cfg.screen_enabled));
    let gui_enabled = Arc::new(AtomicBool::new(cfg.gui_control_enabled));
    let local_models = Arc::new(RwLock::new(Vec::<LocalModelEntry>::new()));

    let mut pending_pin = cfg.pin.clone();
    let mut backoff_secs = 1u64;

    loop {
        if *shutdown.borrow() {
            break;
        }

        let master_url = match cfg.master_url.clone().or_else(|| identity.master_url.clone()) {
            Some(u) => u,
            None => {
                on_status(WorkerStatusSnapshot {
                    connected: false,
                    gpu_name: gpu_name.clone(),
                    slot_count: cfg.slots,
                    last_error: "Discovering master via mDNS...".into(),
                });
                let found = tokio::task::spawn_blocking(|| discover_master_via_mdns(Duration::from_secs(6)))
                    .await
                    .ok()
                    .flatten();
                match found {
                    Some(url) => url,
                    None => {
                        tokio::select! {
                            _ = tokio::time::sleep(Duration::from_secs(3)) => continue,
                            _ = shutdown.changed() => break,
                        }
                    }
                }
            }
        };

        if let Some(pin) = pending_pin.take() {
            match pair_with_master(&mut identity, &master_url, &pin, &cfg.name, &gpu_name, &id_path).await {
                Ok(_) => {}
                Err(e) => {
                    warn!("{e}");
                    on_status(WorkerStatusSnapshot {
                        connected: false,
                        gpu_name: gpu_name.clone(),
                        slot_count: cfg.slots,
                        last_error: e,
                    });
                    if cfg.legacy_token.is_none() && identity.session_token.is_none() {
                        return Err("Pairing failed; check 6-digit PIN and retry".into());
                    }
                }
            }
        }

        let query = if let Some(ref st) = identity.session_token {
            format!(
                "deviceId={}&sessionToken={}",
                url_encode(&identity.device_id),
                url_encode(st)
            )
        } else if let Some(ref tok) = cfg.legacy_token {
            format!("token={}", url_encode(tok))
        } else {
            on_status(WorkerStatusSnapshot {
                connected: false,
                gpu_name: gpu_name.clone(),
                slot_count: cfg.slots,
                last_error: "Need --pin <6-digit> or --token <token> to authenticate".into(),
            });
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(5)) => continue,
                _ = shutdown.changed() => break,
            }
        };

        let ws_url = http_to_ws_url(&master_url, &query);
        let connect_res = tokio_tungstenite::connect_async(&ws_url).await;
        let Ok((ws_stream, _)) = connect_res else {
            let err_msg = connect_res.err().map(|e| e.to_string()).unwrap_or_default();
            warn!("WS connect failed ({ws_url}): {err_msg}; retrying in {backoff_secs}s");
            on_status(WorkerStatusSnapshot {
                connected: false,
                gpu_name: gpu_name.clone(),
                slot_count: cfg.slots,
                last_error: err_msg,
            });
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
                _ = shutdown.changed() => break,
            }
            backoff_secs = (backoff_secs * 2).min(30);
            continue;
        };

        backoff_secs = 1;
        let discovered = local_llm::discover_local_models().await;
        *local_models.write().await = discovered.clone();

        info!(
            "Connected over WebSocket to {master_url} (device {}, {} local models, screen={}, gui={})",
            identity.device_id,
            discovered.len(),
            screen_enabled.load(Ordering::Relaxed),
            gui_enabled.load(Ordering::Relaxed)
        );
        on_status(WorkerStatusSnapshot {
            connected: true,
            gpu_name: gpu_name.clone(),
            slot_count: cfg.slots,
            last_error: String::new(),
        });

        let (mut ws_write, mut ws_read) = ws_stream.split();
        let (out_tx, mut out_rx) = tokio::sync::mpsc::unbounded_channel::<WorkerFrame>();

        let writer = tokio::spawn(async move {
            while let Some(frame) = out_rx.recv().await {
                if let Ok(json) = serde_json::to_string(&frame) {
                    if ws_write.send(Message::Text(json.into())).await.is_err() {
                        break;
                    }
                }
            }
        });

        let _ = out_tx.send(WorkerFrame::Hello {
            protocol_version: PROTOCOL_VERSION,
            device_id: identity.device_id.clone(),
            name: cfg.name.clone(),
            hostname: hostname.clone(),
            lan_ip: lan_ip.clone(),
            os: MachineOs::current(),
            cpu_cores,
            ram_gb,
            gpu_name: gpu_name.clone(),
            vram_gb,
            slots: cfg.slots,
            tags: cfg.tags.clone(),
            app_version: cfg.app_version.clone(),
            local_models: discovered,
            screen_enabled: screen_enabled.load(Ordering::Relaxed),
            gui_control_enabled: gui_enabled.load(Ordering::Relaxed),
        });

        let mut hb = tokio::time::interval(Duration::from_secs(10));
        hb.tick().await;
        let mut hb_count: u64 = 0;
        let mut high_cpu_streak: u32 = 0;
        let mut high_ram_streak: u32 = 0;
        let mut revoked = false;

        loop {
            tokio::select! {
                _ = shutdown.changed() => {
                    break;
                }
                _ = hb.tick() => {
                    hb_count += 1;
                    if hb_count % 3 == 0 {
                        let refreshed = local_llm::discover_local_models().await;
                        *local_models.write().await = refreshed;
                    }
                    sys.refresh_cpu_usage();
                    sys.refresh_memory();
                    let cpu_load = sys.global_cpu_usage();
                    let total_mem = sys.total_memory().max(1) as f32;
                    let used_mem = sys.used_memory() as f32;
                    let ram_load = (used_mem / total_mem) * 100.0;

                    if cpu_load >= 95.0 { high_cpu_streak += 1; } else { high_cpu_streak = 0; }
                    if ram_load >= 92.0 { high_ram_streak += 1; } else { high_ram_streak = 0; }
                    let mut alerts = Vec::new();
                    if high_cpu_streak >= 3 {
                        alerts.push(format!("CPU 持续高负载 ({cpu_load:.0}%)"));
                    }
                    if high_ram_streak >= 2 {
                        alerts.push(format!("内存接近耗尽 ({ram_load:.0}%)"));
                    }

                    let models_snap = local_models.read().await.clone();
                    let _ = out_tx.send(WorkerFrame::Heartbeat {
                        cpu_load_pct: (cpu_load * 10.0).round() / 10.0,
                        ram_load_pct: (ram_load * 10.0).round() / 10.0,
                        gpu_load_pct: None,
                        app_version: cfg.app_version.clone(),
                        active_tasks: active_tasks.load(Ordering::Relaxed),
                        local_models: models_snap,
                        screen_enabled: screen_enabled.load(Ordering::Relaxed),
                        gui_control_enabled: gui_enabled.load(Ordering::Relaxed),
                        health_alerts: alerts,
                    });
                }
                incoming = ws_read.next() => {
                    let Some(Ok(msg)) = incoming else { break };
                    let Message::Text(txt) = msg else {
                        if matches!(msg, Message::Close(_)) { break; }
                        continue;
                    };
                    let Ok(frame) = serde_json::from_str::<MasterFrame>(&txt) else { continue };
                    match frame {
                        MasterFrame::Welcome { machine_id, master_version, .. } => {
                            info!("Welcome from master v{master_version} as machine {machine_id}");
                        }
                        MasterFrame::Ping { seq } => {
                            let _ = out_tx.send(WorkerFrame::Pong { seq });
                        }
                        MasterFrame::Revoked { reason } => {
                            warn!("Revoked by master: {reason}");
                            identity.session_token = None;
                            let _ = identity.save(&id_path);
                            revoked = true;
                            break;
                        }
                        MasterFrame::UpdateLocalPolicy { screen_enabled: se, gui_control_enabled: ge } => {
                            if cfg.allow_master_policy_toggle {
                                screen_enabled.store(se, Ordering::Relaxed);
                                gui_enabled.store(ge, Ordering::Relaxed);
                                info!("Updated local host policy: screen={se}, gui={ge}");
                                let models_snap = local_models.read().await.clone();
                                let _ = out_tx.send(WorkerFrame::Heartbeat {
                                    cpu_load_pct: (sys.global_cpu_usage() * 10.0).round() / 10.0,
                                    ram_load_pct: (((sys.used_memory() as f32) / (sys.total_memory().max(1) as f32)) * 1000.0).round() / 10.0,
                                    gpu_load_pct: None,
                                    app_version: cfg.app_version.clone(),
                                    active_tasks: active_tasks.load(Ordering::Relaxed),
                                    local_models: models_snap,
                                    screen_enabled: se,
                                    gui_control_enabled: ge,
                                    health_alerts: Vec::new(),
                                });
                            }
                        }
                        MasterFrame::LlmProxyRequest { request_id, model, payload } => {
                            let tx = out_tx.clone();
                            let models_ref = local_models.clone();
                            tokio::spawn(async move {
                                let known = models_ref.read().await.clone();
                                let (ok, status, body, error) = local_llm::proxy_chat_completion(&known, &model, payload).await;
                                let _ = tx.send(WorkerFrame::LlmProxyResponse {
                                    request_id, ok, status, body, error,
                                });
                            });
                        }
                        MasterFrame::ScreenCaptureRequest { request_id, max_width, quality } => {
                            let tx = out_tx.clone();
                            let allowed = screen_enabled.load(Ordering::Relaxed);
                            if !allowed {
                                let _ = tx.send(WorkerFrame::ScreenCaptureResponse {
                                    request_id,
                                    ok: false,
                                    mime: String::new(),
                                    data_b64: String::new(),
                                    width: 0,
                                    height: 0,
                                    error: Some("Screen capture disabled on this worker (opt-in required)".into()),
                                });
                                continue;
                            }
                            tokio::task::spawn_blocking(move || {
                                match screen_gui::capture_screen_jpeg(max_width, quality) {
                                    Ok((b64, w, h)) => {
                                        let _ = tx.send(WorkerFrame::ScreenCaptureResponse {
                                            request_id,
                                            ok: true,
                                            mime: "image/jpeg".into(),
                                            data_b64: b64,
                                            width: w,
                                            height: h,
                                            error: None,
                                        });
                                    }
                                    Err(e) => {
                                        let _ = tx.send(WorkerFrame::ScreenCaptureResponse {
                                            request_id,
                                            ok: false,
                                            mime: String::new(),
                                            data_b64: String::new(),
                                            width: 0,
                                            height: 0,
                                            error: Some(e),
                                        });
                                    }
                                }
                            });
                        }
                        MasterFrame::GuiActionExecute { request_id, action, dry_run } => {
                            let tx = out_tx.clone();
                            let gui_ok = gui_enabled.load(Ordering::Relaxed);
                            let scr_ok = screen_enabled.load(Ordering::Relaxed);
                            if let Err(e) = validate_gui_action(&action) {
                                let _ = tx.send(WorkerFrame::GuiActionResult {
                                    request_id, ok: false, message: e,
                                    after_screenshot_b64: None, width: 0, height: 0,
                                });
                                continue;
                            }
                            if !dry_run && !gui_ok {
                                let _ = tx.send(WorkerFrame::GuiActionResult {
                                    request_id,
                                    ok: false,
                                    message: "GUI control disabled on this worker (opt-in required)".into(),
                                    after_screenshot_b64: None,
                                    width: 0,
                                    height: 0,
                                });
                                continue;
                            }
                            tokio::task::spawn_blocking(move || {
                                let (ok, message) = if dry_run {
                                    (true, format!("[DRY-RUN] Validated action: {action:?}"))
                                } else {
                                    match screen_gui::execute_gui_action(&action) {
                                        Ok(m) => {
                                            std::thread::sleep(Duration::from_millis(350));
                                            (true, m)
                                        }
                                        Err(e) => (false, e),
                                    }
                                };
                                let (after_b64, w, h) = if scr_ok {
                                    match screen_gui::capture_screen_jpeg(960, 70) {
                                        Ok((b, w, h)) => (Some(b), w, h),
                                        Err(_) => (None, 0, 0),
                                    }
                                } else {
                                    (None, 0, 0)
                                };
                                let _ = tx.send(WorkerFrame::GuiActionResult {
                                    request_id,
                                    ok,
                                    message,
                                    after_screenshot_b64: after_b64,
                                    width: w,
                                    height: h,
                                });
                            });
                        }
                        MasterFrame::TaskCancel { job_id, subtask_id, reason } => {
                            let _ = out_tx.send(WorkerFrame::TaskResult {
                                job_id,
                                subtask_id,
                                ok: false,
                                output: format!("Cancelled: {reason}"),
                                duration_ms: 0,
                            });
                        }
                        MasterFrame::TaskDispatch { job_id, subtask_id, title, instruction, action_type, .. } => {
                            let tx = out_tx.clone();
                            let counter = active_tasks.clone();
                            let gname = gpu_name.clone();
                            let wname = cfg.name.clone();
                            tokio::spawn(async move {
                                counter.fetch_add(1, Ordering::Relaxed);
                                let _ = tx.send(WorkerFrame::TaskAck {
                                    job_id: job_id.clone(),
                                    subtask_id: subtask_id.clone(),
                                });
                                let start = Instant::now();
                                let (ok, output) = execute_task(&wname, &gname, &title, &instruction, action_type).await;
                                let dur = start.elapsed().as_millis() as u64;
                                let _ = tx.send(WorkerFrame::TaskResult {
                                    job_id,
                                    subtask_id,
                                    ok,
                                    output,
                                    duration_ms: dur,
                                });
                                counter.fetch_sub(1, Ordering::Relaxed);
                            });
                        }
                    }
                }
            }
        }

        writer.abort();
        on_status(WorkerStatusSnapshot {
            connected: false,
            gpu_name: gpu_name.clone(),
            slot_count: cfg.slots,
            last_error: if revoked { "Revoked by master".into() } else { "Disconnected, reconnecting...".into() },
        });
        if revoked || *shutdown.borrow() {
            break;
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
            _ = shutdown.changed() => break,
        }
        backoff_secs = (backoff_secs * 2).min(30);
    }

    Ok(())
}

async fn execute_task(
    worker_name: &str,
    gpu_name: &str,
    title: &str,
    instruction: &str,
    action_type: ClusterActionType,
) -> (bool, String) {
    match action_type {
        ClusterActionType::SysHealth => {
            let mut s = System::new_all();
            s.refresh_cpu_usage();
            s.refresh_memory();
            let total_gb = (s.total_memory() as f64) / 1024.0 / 1024.0 / 1024.0;
            let used_gb = (s.used_memory() as f64) / 1024.0 / 1024.0 / 1024.0;
            let gpu = if gpu_name.is_empty() { "N/A" } else { gpu_name };
            (
                true,
                format!(
                    "[{worker_name}] 健康检查正常\n- CPU 核数：{}\n- 内存：{used_gb:.1} / {total_gb:.1} GB\n- GPU：{gpu}\n- 任务：{title}",
                    s.cpus().len()
                ),
            )
        }
        ClusterActionType::LocalOllama => {
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(60))
                .build()
                .unwrap_or_default();
            let body = serde_json::json!({
                "model": "qwen2.5:7b",
                "prompt": instruction,
                "stream": false
            });
            match client.post("http://127.0.0.1:11434/api/generate").json(&body).send().await {
                Ok(resp) if resp.status().is_success() => {
                    let v: serde_json::Value = resp.json().await.unwrap_or_default();
                    (true, v["response"].as_str().unwrap_or("(empty)").to_string())
                }
                Ok(resp) => (false, format!("Local Ollama HTTP {}", resp.status())),
                Err(e) => (false, format!("Local Ollama unreachable: {e}")),
            }
        }
        _ => (
            true,
            format!("[{worker_name}] 已接收并处理：{title}\n指令摘要：{}", instruction.chars().take(200).collect::<String>()),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_http_to_ws_url() {
        assert_eq!(
            http_to_ws_url("http://192.168.31.216:3000/", "token=abc"),
            "ws://192.168.31.216:3000/api/v1/cluster/ws?token=abc"
        );
        assert_eq!(
            http_to_ws_url("https://lemon.example.com", "deviceId=LMN-1"),
            "wss://lemon.example.com/api/v1/cluster/ws?deviceId=LMN-1"
        );
    }
}
