use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use lemon_protocol::pairing::{
    generate_session_token, generate_six_digit_pin, is_valid_pin_format, PairPinResponse,
    PairRequest, PairResponse, PIN_MAX_ATTEMPTS, PIN_TTL_SECONDS,
};
use lemon_protocol::types::{
    AutopilotPolicy, AutopilotRule, AutopilotScheduleType, ClusterActionType, ClusterJob,
    ClusterJobMode, ClusterNodeMode, ClusterReleaseAuditEntry, ClusterReleaseLedger,
    ClusterSubTask, IsolationMode, LanMachine, MachineOs, MachineReleaseOverride, WorkerSlot,
    WorkerSlotStatus,
};
use lemon_protocol::ws::{MasterFrame, WorkerFrame, PROTOCOL_VERSION};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::state::{AppState, ConnectedWsWorker, APP_VERSION};

// --- Pairing & Discovery (Standard LAN Protocol v1) ---

pub async fn get_discovered_peers(State(state): State<Arc<AppState>>) -> Json<Value> {
    let peers = state.discovered_peers.read().await.clone();
    Json(json!({
        "serviceType": lemon_protocol::MDNS_SERVICE_TYPE,
        "mdnsActive": state.mdns_enabled(),
        "masterDeviceId": state.identity.device_id,
        "peers": peers,
    }))
}

pub async fn create_pairing_pin(State(state): State<Arc<AppState>>) -> Json<Value> {
    let pin = generate_six_digit_pin();
    let expires_unix = Utc::now().timestamp() + PIN_TTL_SECONDS;
    let expires_at = chrono::DateTime::from_timestamp(expires_unix, 0)
        .map(|d| d.to_rfc3339())
        .unwrap_or_else(|| Utc::now().to_rfc3339());
    let _ = state.db.store_pairing_pin(&pin, expires_unix);
    let primary = state.network_info().primary_url;
    let resp = PairPinResponse {
        command_hint: format!("lemon-worker.exe --master {primary} --pin {pin}"),
        pin,
        expires_at,
        ttl_seconds: PIN_TTL_SECONDS,
        master_device_id: state.identity.device_id.clone(),
    };
    Json(json!(resp))
}

pub async fn submit_pair_request(
    State(state): State<Arc<AppState>>,
    Json(req): Json<PairRequest>,
) -> Response {
    if !is_valid_pin_format(&req.pin) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "PIN must be 6 digits", "code": "INVALID_PIN" }))).into_response();
    }
    let now_unix = Utc::now().timestamp();
    if let Err(e) = req.verify_self(now_unix) {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": e.to_string(), "code": "PAIR_SIG_FAILED" }))).into_response();
    }
    if let Err(code) = state.db.consume_pairing_pin(&req.pin, now_unix, PIN_MAX_ATTEMPTS) {
        let msg = match code {
            "pin_locked" => "PIN locked after too many failed attempts",
            "pin_mismatch" => "Invalid PIN code",
            _ => "PIN expired or already used",
        };
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": msg, "code": code.to_uppercase() }))).into_response();
    }
    let session_token = generate_session_token();
    if let Err(e) = state.db.upsert_paired_device(
        &req.device_id,
        &req.name,
        &req.os,
        &req.gpu_name,
        &req.public_key_hex,
        &session_token,
    ) {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response();
    }
    Json(PairResponse {
        device_id: req.device_id,
        session_token,
        master_device_id: state.identity.device_id.clone(),
        master_public_key_hex: state.identity.public_key_hex.clone(),
        protocol_version: PROTOCOL_VERSION,
    })
    .into_response()
}

pub async fn list_paired_devices(State(state): State<Arc<AppState>>) -> Json<Value> {
    let online_ids = state.online_device_ids().await;
    let devices = state.db.list_paired_devices(&online_ids);
    Json(json!({
        "masterDeviceId": state.identity.device_id,
        "devices": devices,
    }))
}

pub async fn revoke_device(
    State(state): State<Arc<AppState>>,
    Path(device_id): Path<String>,
) -> Response {
    let ok = state.db.revoke_paired_device(&device_id);
    if !ok {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))).into_response();
    }
    // Immediately drop any live WS session for this device
    let mut workers = state.live_ws_workers.write().await;
    let to_drop: Vec<String> = workers
        .iter()
        .filter(|(_, w)| w.device_id.as_deref() == Some(device_id.as_str()))
        .map(|(k, _)| k.clone())
        .collect();
    for k in to_drop {
        if let Some(w) = workers.remove(&k) {
            let _ = w.tx.send(MasterFrame::Revoked {
                reason: "Device revoked by master".into(),
            });
        }
    }
    Json(json!({ "ok": true, "deviceId": device_id })).into_response()
}

// --- Full-Duplex WebSocket Control Plane (`/api/v1/cluster/ws`) ---

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WsAuthQuery {
    pub device_id: Option<String>,
    pub session_token: Option<String>,
    pub token: Option<String>,
}

fn extract_header_token(headers: &HeaderMap) -> Option<String> {
    if let Some(v) = headers.get("x-lemon-token").and_then(|v| v.to_str().ok()) {
        let t = v.trim();
        if !t.is_empty() { return Some(t.to_string()); }
    }
    if let Some(v) = headers.get("authorization").and_then(|v| v.to_str().ok()) {
        if let Some(rest) = v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")) {
            let t = rest.trim();
            if !t.is_empty() { return Some(t.to_string()); }
        }
    }
    None
}

pub async fn cluster_ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(q): Query<WsAuthQuery>,
) -> Response {
    let mut authed_device_id: Option<String> = None;
    let mut authorized = false;

    if let (Some(did), Some(st)) = (q.device_id.as_deref(), q.session_token.as_deref()) {
        if !did.is_empty() && !st.is_empty() && state.db.verify_paired_session(did, st) {
            authorized = true;
            authed_device_id = Some(did.to_string());
        }
    }
    if !authorized {
        let candidate = q.token.clone().or_else(|| extract_header_token(&headers));
        if let Some(tok) = candidate {
            if state.verify_legacy_token(&tok) {
                authorized = true;
            }
        }
    }
    if !authorized {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Unauthorized WebSocket worker", "code": "UNAUTHORIZED" })),
        )
            .into_response();
    }

    ws.on_upgrade(move |socket| handle_ws_connection(socket, state, authed_device_id))
}

async fn handle_ws_connection(
    socket: WebSocket,
    state: Arc<AppState>,
    authed_device_id: Option<String>,
) {
    let (mut ws_sender, mut ws_receiver) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<MasterFrame>();

    let writer = tokio::spawn(async move {
        while let Some(frame) = rx.recv().await {
            let is_revoked = matches!(frame, MasterFrame::Revoked { .. });
            if let Ok(text) = serde_json::to_string(&frame) {
                if ws_sender.send(Message::Text(text.into())).await.is_err() {
                    break;
                }
            }
            if is_revoked {
                let _ = ws_sender.close().await;
                break;
            }
        }
    });

    let mut registered_machine_id: Option<String> = None;
    let mut ping_seq: u64 = 0;
    let mut ping_interval = tokio::time::interval(Duration::from_secs(15));
    ping_interval.tick().await;

    loop {
        tokio::select! {
            _ = ping_interval.tick() => {
                ping_seq += 1;
                if tx.send(MasterFrame::Ping { seq: ping_seq }).is_err() {
                    break;
                }
            }
            incoming = ws_receiver.next() => {
                let Some(Ok(msg)) = incoming else { break };
                let Message::Text(txt) = msg else {
                    if matches!(msg, Message::Close(_)) { break; }
                    continue;
                };
                let Ok(frame) = serde_json::from_str::<WorkerFrame>(&txt) else { continue };
                match frame {
                    WorkerFrame::Hello {
                        device_id, name, hostname, lan_ip, os, cpu_cores, ram_gb,
                        gpu_name, vram_gb, slots, tags, app_version,
                        local_models, screen_enabled, gui_control_enabled, ..
                    } => {
                        let eff_dev = authed_device_id.clone().or_else(|| if device_id.is_empty() { None } else { Some(device_id) });
                        if let Some(ref did) = eff_dev {
                            state.db.touch_paired_device(did);
                        }
                        let mid = eff_dev
                            .as_deref()
                            .map(|d| format!("ws_{}", d.to_lowercase().replace('-', "_")))
                            .unwrap_or_else(|| format!("ws_{}", sanitize_slug(&hostname)));
                        upsert_ws_machine(
                            &state, &mid, eff_dev.as_deref(), &name, &hostname, &lan_ip, os,
                            cpu_cores, ram_gb, &gpu_name, vram_gb, slots, tags, &app_version,
                            local_models, screen_enabled, gui_control_enabled,
                        ).await;
                        state.live_ws_workers.write().await.insert(
                            mid.clone(),
                            ConnectedWsWorker {
                                machine_id: mid.clone(),
                                device_id: eff_dev,
                                tx: tx.clone(),
                            },
                        );
                        registered_machine_id = Some(mid.clone());
                        let _ = tx.send(MasterFrame::Welcome {
                            protocol_version: PROTOCOL_VERSION,
                            machine_id: mid,
                            master_device_id: state.identity.device_id.clone(),
                            master_version: APP_VERSION.to_string(),
                            heartbeat_interval_secs: 10,
                        });
                    }
                    WorkerFrame::Heartbeat {
                        cpu_load_pct, ram_load_pct, app_version, active_tasks,
                        local_models, screen_enabled, gui_control_enabled, health_alerts, ..
                    } => {
                        if let Some(ref mid) = registered_machine_id {
                            update_machine_heartbeat(
                                &state, mid, cpu_load_pct, ram_load_pct, &app_version, active_tasks > 0,
                                Some((local_models, screen_enabled, gui_control_enabled, health_alerts)),
                            ).await;
                        }
                        if let Some(ref did) = authed_device_id {
                            state.db.touch_paired_device(did);
                        }
                    }
                    WorkerFrame::LlmProxyResponse { ref request_id, .. } => {
                        let req_id = request_id.clone();
                        if let Some(waiter) = state.pending_llm_calls.write().await.remove(&req_id) {
                            let _ = waiter.send(frame);
                        }
                    }
                    WorkerFrame::ScreenCaptureResponse { ref request_id, .. } => {
                        let req_id = request_id.clone();
                        if let Some(waiter) = state.pending_screen_calls.write().await.remove(&req_id) {
                            let _ = waiter.send(frame);
                        }
                    }
                    WorkerFrame::GuiActionResult { ref request_id, .. } => {
                        let req_id = request_id.clone();
                        if let Some(waiter) = state.pending_gui_calls.write().await.remove(&req_id) {
                            let _ = waiter.send(frame);
                        }
                    }
                    WorkerFrame::TaskAck { job_id, subtask_id } => {
                        mark_subtask_status(&state, &job_id, &subtask_id, "running", None, 0).await;
                    }
                    WorkerFrame::TaskLog { job_id, subtask_id, line, .. } => {
                        append_subtask_log(&state, &job_id, &subtask_id, &line).await;
                    }
                    WorkerFrame::TaskResult { job_id, subtask_id, ok, output, duration_ms } => {
                        let st = if ok { "completed" } else { "failed" };
                        mark_subtask_status(&state, &job_id, &subtask_id, st, Some(&output), duration_ms).await;
                    }
                    WorkerFrame::Pong { .. } => {}
                }
            }
        }
    }

    if let Some(mid) = registered_machine_id {
        state.live_ws_workers.write().await.remove(&mid);
        set_machine_offline(&state, &mid).await;
    }
    writer.abort();
}

fn sanitize_slug(raw: &str) -> String {
    let s: String = raw
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '_' })
        .collect();
    if s.is_empty() { "node".into() } else { s }
}

fn build_slots(machine_id: &str, name: &str, cpu_cores: u32, ram_gb: u32, vram_gb: u32, count: u32, tags: &[String]) -> Vec<WorkerSlot> {
    let c = count.clamp(1, 12);
    let cpu_q = (cpu_cores / c).max(1);
    let ram_q = ((ram_gb as f64 / c as f64) * 10.0).round() / 10.0;
    let vram_q = ((vram_gb as f64 / c as f64) * 10.0).round() / 10.0;
    (0..c)
        .map(|i| WorkerSlot {
            id: format!("{machine_id}_slot_{}", i + 1),
            name: format!("{name} #{}", i + 1),
            persona_role: "通用算力体".into(),
            bound_agent_id: String::new(),
            capabilities: if tags.is_empty() { vec!["sys_health".into(), "lan".into()] } else { tags.to_vec() },
            cpu_quota: cpu_q,
            ram_quota_gb: ram_q.max(0.5),
            vram_quota_gb: vram_q,
            isolation_dir: format!("~/.lemon-worker/slots/{machine_id}_slot_{}", i + 1),
            status: WorkerSlotStatus::Idle,
            current_task_id: String::new(),
            completed_count: 0,
        })
        .collect()
}

#[allow(clippy::too_many_arguments)]
async fn upsert_ws_machine(
    state: &AppState,
    mid: &str,
    device_id: Option<&str>,
    name: &str,
    hostname: &str,
    lan_ip: &str,
    os: MachineOs,
    cpu_cores: u32,
    ram_gb: u32,
    gpu_name: &str,
    vram_gb: u32,
    slots: u32,
    tags: Vec<String>,
    app_version: &str,
    local_models: Vec<lemon_protocol::ws::LocalModelEntry>,
    screen_enabled: bool,
    gui_control_enabled: bool,
) {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    let now = Utc::now().to_rfc3339();
    let slot_list = build_slots(mid, name, cpu_cores, ram_gb, vram_gb, slots, &tags);
    if let Some(m) = cs.machines.iter_mut().find(|m| m.id == mid) {
        m.name = name.to_string();
        m.hostname = hostname.to_string();
        m.lan_ip = lan_ip.to_string();
        m.os = os;
        m.cpu_cores = cpu_cores;
        m.ram_gb = ram_gb;
        m.gpu_name = gpu_name.to_string();
        m.vram_gb = vram_gb;
        m.status = "online".into();
        m.connection_type = "real_lan".into();
        m.tags = tags;
        m.slots = slot_list;
        m.last_heartbeat = now;
        m.app_version = Some(app_version.to_string());
        m.transport = Some("ws".into());
        m.device_id = device_id.map(|s| s.to_string());
        m.local_models = local_models;
        m.screen_enabled = screen_enabled;
        m.gui_control_enabled = gui_control_enabled;
        m.health_alerts.clear();
    } else {
        cs.machines.insert(0, LanMachine {
            id: mid.to_string(),
            name: name.to_string(),
            hostname: hostname.to_string(),
            lan_ip: lan_ip.to_string(),
            os,
            cpu_cores,
            ram_gb,
            gpu_name: gpu_name.to_string(),
            vram_gb,
            mode: if slots <= 1 { ClusterNodeMode::Unified } else { ClusterNodeMode::Split },
            isolation_mode: IsolationMode::ProcessSandbox,
            status: "online".into(),
            connection_type: "real_lan".into(),
            cpu_load_pct: 0.0,
            ram_load_pct: 0.0,
            tags,
            slots: slot_list,
            last_heartbeat: now,
            app_version: Some(app_version.to_string()),
            transport: Some("ws".into()),
            device_id: device_id.map(|s| s.to_string()),
            local_models,
            screen_enabled,
            gui_control_enabled,
            health_alerts: Vec::new(),
        });
    }
    let _ = state.save_cluster_state(&cs);
}

type HeartbeatCaps = (Vec<lemon_protocol::ws::LocalModelEntry>, bool, bool, Vec<String>);

async fn update_machine_heartbeat(
    state: &AppState,
    mid: &str,
    cpu: f32,
    ram: f32,
    app_ver: &str,
    busy: bool,
    caps: Option<HeartbeatCaps>,
) {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    if let Some(m) = cs.machines.iter_mut().find(|m| m.id == mid) {
        m.cpu_load_pct = cpu;
        m.ram_load_pct = ram;
        m.status = if busy { "busy".into() } else { "online".into() };
        m.last_heartbeat = Utc::now().to_rfc3339();
        m.transport = Some("ws".into());
        if !app_ver.is_empty() {
            m.app_version = Some(app_ver.to_string());
        }
        if let Some((models, scr, gui, alerts)) = caps {
            m.local_models = models;
            m.screen_enabled = scr;
            m.gui_control_enabled = gui;
            m.health_alerts = alerts;
        }
        let _ = state.save_cluster_state(&cs);
    }
}

async fn set_machine_offline(state: &AppState, mid: &str) {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    if let Some(m) = cs.machines.iter_mut().find(|m| m.id == mid) {
        m.status = "offline".into();
        let _ = state.save_cluster_state(&cs);
    }
}

async fn mark_subtask_status(state: &AppState, job_id: &str, subtask_id: &str, status: &str, output: Option<&str>, duration_ms: u64) {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    let now = Utc::now().to_rfc3339();
    if let Some(job) = cs.jobs.iter_mut().find(|j| j.id == job_id) {
        if let Some(st) = job.subtasks.iter_mut().find(|s| s.id == subtask_id) {
            st.status = status.to_string();
            if let Some(out) = output { st.output = out.to_string(); }
            if duration_ms > 0 { st.duration_ms = duration_ms; }
        }
        let all_done = job.subtasks.iter().all(|s| s.status == "completed" || s.status == "failed");
        if all_done {
            let any_fail = job.subtasks.iter().any(|s| s.status == "failed");
            job.status = if any_fail { "failed".into() } else { "completed".into() };
            job.final_summary = job
                .subtasks
                .iter()
                .map(|s| format!("### {}\n{}", s.title, s.output))
                .collect::<Vec<_>>()
                .join("\n\n");
        } else if status == "running" {
            job.status = "running".into();
        }
        job.updated_at = now;
        let _ = state.save_cluster_state(&cs);
    }
}

async fn append_subtask_log(state: &AppState, job_id: &str, subtask_id: &str, line: &str) {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    if let Some(job) = cs.jobs.iter_mut().find(|j| j.id == job_id) {
        if let Some(st) = job.subtasks.iter_mut().find(|s| s.id == subtask_id) {
            if st.output.len() < 8000 {
                st.output.push_str(line);
                st.output.push('\n');
            }
        }
        let _ = state.save_cluster_state(&cs);
    }
}

// --- Legacy Compatible `/api/cluster/*` Endpoints ---

pub async fn get_network_info(State(state): State<Arc<AppState>>) -> Json<Value> {
    Json(json!(state.network_info()))
}

pub async fn get_cluster_state(State(state): State<Arc<AppState>>) -> Json<Value> {
    let cs = state.load_cluster_state();
    let ws_workers = state.live_ws_workers.read().await;
    let machines: Vec<LanMachine> = cs
        .machines
        .into_iter()
        .map(|mut m| {
            if ws_workers.contains_key(&m.id) {
                if m.status == "offline" { m.status = "online".into(); }
                m.transport = Some("ws".into());
            }
            m
        })
        .collect();
    Json(json!({
        "machines": machines,
        "jobs": cs.jobs,
        "autopilotRules": cs.autopilot_rules,
        "networkInfo": state.network_info(),
        "pairingToken": state.effective_cluster_token(),
        "tokenConfiguredViaEnv": state.legacy_token_env.is_some(),
        "masterDeviceId": state.identity.device_id,
        "wsConnectedCount": ws_workers.len(),
        "mdnsActive": state.mdns_enabled(),
    }))
}

pub async fn get_worker_script(State(state): State<Arc<AppState>>) -> Response {
    let primary = state.network_info().primary_url;
    let script = format!(
        "# Lemon v0.2.1 Rust Worker Quick Join\n# Download lemon-worker.exe (~3-4 MB) and run:\nlemon-worker.exe --master {primary} --pin <6_DIGIT_PIN>\n"
    );
    (StatusCode::OK, [("content-type", "text/plain; charset=utf-8")], script).into_response()
}

pub async fn add_node(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Json<Value> {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    let id = format!("node_{}", &uuid::Uuid::new_v4().simple().to_string()[..8]);
    let name = body["name"].as_str().unwrap_or("New Node").to_string();
    let cpu = body["cpuCores"].as_u64().unwrap_or(8) as u32;
    let ram = body["ramGb"].as_u64().unwrap_or(16) as u32;
    let vram = body["vramGb"].as_u64().unwrap_or(0) as u32;
    let slot_count = body["slotCount"].as_u64().unwrap_or(2) as u32;
    let tags: Vec<String> = body["tags"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
    let machine = LanMachine {
        id: id.clone(),
        slots: build_slots(&id, &name, cpu, ram, vram, slot_count, &tags),
        name,
        hostname: body["hostname"].as_str().unwrap_or("lan-node").to_string(),
        lan_ip: body["lanIp"].as_str().unwrap_or("192.168.1.10").to_string(),
        os: serde_json::from_value(body["os"].clone()).unwrap_or(MachineOs::Windows),
        cpu_cores: cpu,
        ram_gb: ram,
        gpu_name: body["gpuName"].as_str().unwrap_or("").to_string(),
        vram_gb: vram,
        mode: serde_json::from_value(body["mode"].clone()).unwrap_or(ClusterNodeMode::Split),
        isolation_mode: serde_json::from_value(body["isolationMode"].clone()).unwrap_or(IsolationMode::ProcessSandbox),
        status: "online".into(),
        connection_type: "simulated".into(),
        cpu_load_pct: 12.0,
        ram_load_pct: 28.0,
        tags,
        last_heartbeat: Utc::now().to_rfc3339(),
        app_version: Some(APP_VERSION.to_string()),
        transport: None,
        device_id: None,
        local_models: Vec::new(),
        screen_enabled: false,
        gui_control_enabled: false,
        health_alerts: Vec::new(),
    };
    cs.machines.push(machine.clone());
    let _ = state.save_cluster_state(&cs);
    Json(json!({ "machine": machine }))
}

pub async fn update_node(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    let Some(m) = cs.machines.iter_mut().find(|m| m.id == id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "节点不存在" }))).into_response();
    };
    if let Some(st) = body["status"].as_str() { m.status = st.to_string(); }
    if let Some(mode) = body.get("mode").and_then(|v| serde_json::from_value::<ClusterNodeMode>(v.clone()).ok()) {
        m.mode = mode;
    }
    if let Some(iso) = body.get("isolationMode").and_then(|v| serde_json::from_value::<IsolationMode>(v.clone()).ok()) {
        m.isolation_mode = iso;
    }
    if let Some(sc) = body["slotCount"].as_u64() {
        m.slots = build_slots(&m.id, &m.name, m.cpu_cores, m.ram_gb, m.vram_gb, sc as u32, &m.tags);
    }
    let updated = m.clone();
    let _ = state.save_cluster_state(&cs);
    Json(json!({ "machine": updated })).into_response()
}

pub async fn delete_node(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Json<Value> {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    cs.machines.retain(|m| m.id != id);
    let _ = state.save_cluster_state(&cs);
    Json(json!({ "ok": true }))
}

pub async fn create_job(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Json<Value> {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    let now = Utc::now().to_rfc3339();
    let subtasks: Vec<ClusterSubTask> = body["subtasks"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .enumerate()
        .map(|(i, s)| ClusterSubTask {
            id: s["id"].as_str().filter(|x| !x.is_empty()).map(|x| x.to_string()).unwrap_or_else(|| format!("sub_{i}")),
            title: s["title"].as_str().unwrap_or("子任务").to_string(),
            instruction: s["instruction"].as_str().unwrap_or("").to_string(),
            required_capabilities: s["requiredCapabilities"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(|x| x.to_string())).collect()).unwrap_or_default(),
            target_machine_id: s["targetMachineId"].as_str().unwrap_or("").to_string(),
            target_slot_id: s["targetSlotId"].as_str().unwrap_or("").to_string(),
            depends_on: s["dependsOn"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(|x| x.to_string())).collect()).unwrap_or_default(),
            status: "queued".into(),
            output: String::new(),
            duration_ms: 0,
            action_type: Some(serde_json::from_value(s["actionType"].clone()).unwrap_or(ClusterActionType::SysHealth)),
        })
        .collect();
    let job = ClusterJob {
        id: format!("job_{}", &uuid::Uuid::new_v4().simple().to_string()[..10]),
        title: body["title"].as_str().unwrap_or("集群任务").to_string(),
        mode: serde_json::from_value(body["mode"].clone()).unwrap_or(ClusterJobMode::IsolatedParallel),
        status: "queued".into(),
        subtasks,
        final_summary: String::new(),
        approval_required: None,
        approved_at: None,
        approved_by: None,
        source_rule_id: None,
        trigger_source: Some("manual".into()),
        created_at: now.clone(),
        updated_at: now,
    };
    cs.jobs.insert(0, job.clone());
    cs.jobs.truncate(60);
    let _ = state.save_cluster_state(&cs);
    Json(json!({ "job": job }))
}

/// Marks non-WebSocket `real_lan` nodes offline if their last heartbeat is older than 90s.
pub async fn sweep_stale_real_machines(state: &AppState) -> usize {
    let ws_ids: std::collections::HashSet<String> = state.live_ws_workers.read().await.keys().cloned().collect();
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    let now = Utc::now();
    let mut marked = 0usize;
    for m in cs.machines.iter_mut() {
        if m.connection_type != "real_lan" || m.status == "offline" || ws_ids.contains(&m.id) {
            continue;
        }
        let stale = chrono::DateTime::parse_from_rfc3339(&m.last_heartbeat)
            .map(|ts| (now - ts.with_timezone(&Utc)).num_seconds() > 90)
            .unwrap_or(true);
        if stale {
            m.status = "offline".into();
            marked += 1;
        }
    }
    if marked > 0 {
        let _ = state.save_cluster_state(&cs);
    }
    marked
}

pub async fn quick_dispatch(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let _ = sweep_stale_real_machines(&state).await;
    let goal = body["goal"].as_str().unwrap_or("节点健康巡检").to_string();
    let action_type: ClusterActionType = serde_json::from_value(body["actionType"].clone()).unwrap_or(ClusterActionType::SysHealth);
    let policy: AutopilotPolicy = serde_json::from_value(body["approvalPolicy"].clone()).unwrap_or(AutopilotPolicy::AutoExecute);
    let mode: ClusterJobMode = serde_json::from_value(body["mode"].clone()).unwrap_or(ClusterJobMode::IsolatedParallel);
    let now = Utc::now().to_rfc3339();
    let job_id = format!("job_{}", &uuid::Uuid::new_v4().simple().to_string()[..10]);

    let online_ws_ids: Vec<String> = state.live_ws_workers.read().await.keys().cloned().collect();
    let mut cs = state.load_cluster_state();
    let targets: Vec<(String, String, String)> = cs
        .machines
        .iter()
        .filter(|m| m.status != "offline" && (online_ws_ids.contains(&m.id) || m.connection_type == "real_lan"))
        .map(|m| (m.id.clone(), m.name.clone(), m.slots.first().map(|s| s.id.clone()).unwrap_or_else(|| format!("{}_slot_1", m.id))))
        .collect();
    let effective_targets = if targets.is_empty() {
        cs.machines.iter().take(2).map(|m| (m.id.clone(), m.name.clone(), m.slots.first().map(|s| s.id.clone()).unwrap_or_default())).collect()
    } else {
        targets
    };

    let subtasks: Vec<ClusterSubTask> = effective_targets
        .into_iter()
        .enumerate()
        .map(|(i, (mid, mname, sid))| ClusterSubTask {
            id: format!("sub_{i}"),
            title: format!("{mname} · {goal}"),
            instruction: goal.clone(),
            required_capabilities: Vec::new(),
            target_machine_id: mid,
            target_slot_id: sid,
            depends_on: Vec::new(),
            status: "queued".into(),
            output: String::new(),
            duration_ms: 0,
            action_type: Some(action_type),
        })
        .collect();

    let needs_approval = matches!(policy, AutopilotPolicy::RequireApproval);
    let job = ClusterJob {
        id: job_id.clone(),
        title: goal,
        mode,
        status: if needs_approval { "pending_approval".into() } else { "queued".into() },
        subtasks,
        final_summary: String::new(),
        approval_required: Some(needs_approval),
        approved_at: None,
        approved_by: None,
        source_rule_id: None,
        trigger_source: Some("mobile_quick".into()),
        created_at: now.clone(),
        updated_at: now,
    };
    cs.jobs.insert(0, job.clone());
    cs.jobs.truncate(60);
    let _ = state.save_cluster_state(&cs);

    if !needs_approval {
        let dispatched = dispatch_job_now(&state, &job_id).await;
        return Json(json!({ "job": dispatched.unwrap_or(job) })).into_response();
    }
    Json(json!({ "job": job })).into_response()
}

pub async fn run_job(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    match dispatch_job_now(&state, &id).await {
        Some(job) => Json(json!({ "job": job })).into_response(),
        None => (StatusCode::NOT_FOUND, Json(json!({ "error": "任务不存在" }))).into_response(),
    }
}

pub async fn approve_job(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    {
        let _g = state.cluster_lock.write().await;
        let mut cs = state.load_cluster_state();
        if let Some(j) = cs.jobs.iter_mut().find(|j| j.id == id) {
            j.approved_at = Some(Utc::now().to_rfc3339());
            j.approved_by = Some("owner".into());
            j.status = "queued".into();
            let _ = state.save_cluster_state(&cs);
        }
    }
    run_job(State(state), Path(id)).await
}

pub async fn reject_job(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    let Some(j) = cs.jobs.iter_mut().find(|j| j.id == id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "任务不存在" }))).into_response();
    };
    j.status = "rejected".into();
    j.updated_at = Utc::now().to_rfc3339();
    let out = j.clone();
    let _ = state.save_cluster_state(&cs);
    Json(json!({ "job": out })).into_response()
}

async fn dispatch_job_now(state: &AppState, job_id: &str) -> Option<ClusterJob> {
    let (subtasks, job_title) = {
        let cs = state.load_cluster_state();
        let j = cs.jobs.iter().find(|j| j.id == job_id)?;
        (j.subtasks.clone(), j.title.clone())
    };
    for st in subtasks {
        let frame = MasterFrame::TaskDispatch {
            job_id: job_id.to_string(),
            subtask_id: st.id.clone(),
            slot_id: st.target_slot_id.clone(),
            title: st.title.clone(),
            instruction: st.instruction.clone(),
            action_type: st.action_type.unwrap_or(ClusterActionType::SysHealth),
        };
        let dispatched_ws = {
            let ws_map = state.live_ws_workers.read().await;
            if let Some(worker) = ws_map.get(&st.target_machine_id) {
                worker.tx.send(frame.clone()).is_ok()
            } else {
                false
            }
        };
        if dispatched_ws {
            mark_subtask_status(state, job_id, &st.id, "running", None, 0).await;
            continue;
        }
        // Fallback: queue for legacy HTTP poll workers or complete simulated nodes cleanly
        let is_real = state
            .load_cluster_state()
            .machines
            .iter()
            .any(|m| m.id == st.target_machine_id && m.connection_type == "real_lan");
        if is_real {
            state
                .pending_http_tasks
                .write()
                .await
                .entry(st.target_machine_id.clone())
                .or_default()
                .push(frame);
        } else {
            let sim_out = format!("[模拟节点完成] 已执行：{job_title} / {}", st.title);
            mark_subtask_status(state, job_id, &st.id, "completed", Some(&sim_out), 18).await;
        }
    }
    state.load_cluster_state().jobs.into_iter().find(|j| j.id == job_id)
}

pub async fn ai_plan_cluster(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Json<Value> {
    let goal = body["goal"].as_str().unwrap_or("多机协作任务").to_string();
    let mode = body["mode"].as_str().unwrap_or("cooperative_dag").to_string();
    let cs = state.load_cluster_state();
    let m0 = cs.machines.first().map(|m| m.id.clone()).unwrap_or_default();
    let s0 = cs.machines.first().and_then(|m| m.slots.first()).map(|s| s.id.clone()).unwrap_or_default();
    Json(json!({
        "title": goal,
        "mode": mode,
        "subtasks": [{
            "id": "sub_1",
            "title": format!("执行：{goal}"),
            "instruction": goal,
            "requiredCapabilities": ["sys_health"],
            "targetMachineId": m0,
            "targetSlotId": s0,
            "dependsOn": [],
        }]
    }))
}

// --- Autopilot Rules ---

pub async fn list_autopilot(State(state): State<Arc<AppState>>) -> Json<Value> {
    let cs = state.load_cluster_state();
    Json(json!({ "rules": cs.autopilot_rules }))
}

pub async fn create_autopilot(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Json<Value> {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    let now = Utc::now().to_rfc3339();
    let rule = AutopilotRule {
        id: format!("ap_{}", &uuid::Uuid::new_v4().simple().to_string()[..8]),
        name: body["name"].as_str().unwrap_or("定时巡检").to_string(),
        goal: body["goal"].as_str().unwrap_or("健康检查").to_string(),
        mode: serde_json::from_value(body["mode"].clone()).unwrap_or(ClusterJobMode::IsolatedParallel),
        action_type: serde_json::from_value(body["actionType"].clone()).unwrap_or(ClusterActionType::SysHealth),
        target_tags: body["targetTags"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect()).unwrap_or_default(),
        schedule_type: serde_json::from_value(body["scheduleType"].clone()).unwrap_or(AutopilotScheduleType::IntervalMinutes),
        interval_minutes: body["intervalMinutes"].as_u64().unwrap_or(60) as u32,
        daily_time: body["dailyTime"].as_str().unwrap_or("09:00").to_string(),
        approval_policy: serde_json::from_value(body["approvalPolicy"].clone()).unwrap_or(AutopilotPolicy::RequireApproval),
        enabled: body["enabled"].as_bool().unwrap_or(true),
        last_run_at: String::new(),
        run_count: 0,
        created_at: now.clone(),
        updated_at: now,
    };
    cs.autopilot_rules.insert(0, rule.clone());
    let _ = state.save_cluster_state(&cs);
    Json(json!({ "rule": rule, "rules": cs.autopilot_rules }))
}

pub async fn update_autopilot(State(state): State<Arc<AppState>>, Path(id): Path<String>, Json(body): Json<Value>) -> Response {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    let Some(r) = cs.autopilot_rules.iter_mut().find(|r| r.id == id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "规则不存在" }))).into_response();
    };
    if let Some(e) = body["enabled"].as_bool() { r.enabled = e; }
    if let Some(n) = body["name"].as_str() { r.name = n.to_string(); }
    if let Some(g) = body["goal"].as_str() { r.goal = g.to_string(); }
    r.updated_at = Utc::now().to_rfc3339();
    let updated = r.clone();
    let _ = state.save_cluster_state(&cs);
    Json(json!({ "rule": updated, "rules": cs.autopilot_rules })).into_response()
}

pub async fn delete_autopilot(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Json<Value> {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    cs.autopilot_rules.retain(|r| r.id != id);
    let _ = state.save_cluster_state(&cs);
    Json(json!({ "ok": true, "rules": cs.autopilot_rules }))
}

pub async fn trigger_autopilot(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    let rule = {
        let mut cs = state.load_cluster_state();
        let Some(r) = cs.autopilot_rules.iter_mut().find(|r| r.id == id) else {
            return (StatusCode::NOT_FOUND, Json(json!({ "error": "规则不存在" }))).into_response();
        };
        r.run_count += 1;
        r.last_run_at = Utc::now().to_rfc3339();
        let c = r.clone();
        let _ = state.save_cluster_state(&cs);
        c
    };
    let resp = quick_dispatch(State(state), Json(json!({
        "goal": rule.goal,
        "mode": rule.mode,
        "actionType": rule.action_type,
        "approvalPolicy": rule.approval_policy,
    }))).await;
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap_or_default();
    let v: Value = serde_json::from_slice(&bytes).unwrap_or_default();
    Json(json!({ "job": v["job"], "rule": rule })).into_response()
}

// --- Legacy HTTP Worker Compatibility Endpoints ---

fn authorize_http_worker(state: &AppState, headers: &HeaderMap) -> bool {
    extract_header_token(headers)
        .map(|t| state.verify_legacy_token(&t))
        .unwrap_or(false)
}

pub async fn worker_register(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    if !authorize_http_worker(&state, &headers) {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid cluster token" }))).into_response();
    }
    let name = body["name"].as_str().unwrap_or("Worker").to_string();
    let mid = body["machineId"].as_str().filter(|s| !s.is_empty()).map(|s| s.to_string()).unwrap_or_else(|| format!("lan_{}", sanitize_slug(&name)));
    let cpu = body["cpuCores"].as_u64().unwrap_or(4) as u32;
    let ram = body["ramGb"].as_u64().unwrap_or(8) as u32;
    let vram = body["vramGb"].as_u64().unwrap_or(0) as u32;
    let slots = body["slots"].as_u64().unwrap_or(2) as u32;
    let tags: Vec<String> = body["tags"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
    upsert_ws_machine(
        &state,
        &mid,
        None,
        &name,
        body["hostname"].as_str().unwrap_or(&name),
        body["lanIp"].as_str().unwrap_or("127.0.0.1"),
        serde_json::from_value(body["os"].clone()).unwrap_or(MachineOs::Windows),
        cpu, ram,
        body["gpuName"].as_str().unwrap_or(""),
        vram, slots, tags,
        body["appVersion"].as_str().unwrap_or(APP_VERSION),
        Vec::new(),
        false,
        false,
    ).await;
    Json(json!({ "ok": true, "machineId": mid })).into_response()
}

pub async fn worker_heartbeat(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    if !authorize_http_worker(&state, &headers) {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid cluster token" }))).into_response();
    }
    let mid = body["machineId"].as_str().unwrap_or("");
    let cpu = body["cpuLoadPct"].as_f64().unwrap_or(0.0) as f32;
    let ram = body["ramLoadPct"].as_f64().unwrap_or(0.0) as f32;
    let app_ver = body["appVersion"].as_str().unwrap_or("");
    update_machine_heartbeat(&state, mid, cpu, ram, app_ver, false, None).await;
    Json(json!({ "ok": true })).into_response()
}

pub async fn worker_poll(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    if !authorize_http_worker(&state, &headers) {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid cluster token" }))).into_response();
    }
    let mid = body["machineId"].as_str().unwrap_or("");
    let mut map = state.pending_http_tasks.write().await;
    let task = map.get_mut(mid).and_then(|q| if q.is_empty() { None } else { Some(q.remove(0)) });
    Json(json!({ "task": task })).into_response()
}

pub async fn worker_report(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    if !authorize_http_worker(&state, &headers) {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid cluster token" }))).into_response();
    }
    let job_id = body["jobId"].as_str().unwrap_or("");
    let sub_id = body["subtaskId"].as_str().unwrap_or("");
    let ok = body["ok"].as_bool().unwrap_or(true);
    let output = body["output"].as_str().unwrap_or("");
    let dur = body["durationMs"].as_u64().unwrap_or(0);
    mark_subtask_status(&state, job_id, sub_id, if ok { "completed" } else { "failed" }, Some(output), dur).await;
    Json(json!({ "ok": true })).into_response()
}

// --- Release Reconciliation ---

fn current_ledger(cs: &lemon_protocol::types::ClusterStateDisk) -> ClusterReleaseLedger {
    cs.release_ledger.clone().unwrap_or_else(|| ClusterReleaseLedger {
        master_version: APP_VERSION.to_string(),
        desired_version: APP_VERSION.to_string(),
        previous_stable_version: APP_VERSION.to_string(),
        machine_overrides: HashMap::new(),
        history: Vec::new(),
    })
}

fn build_release_response(cs: &lemon_protocol::types::ClusterStateDisk) -> Value {
    let mut ledger = current_ledger(cs);
    ledger.master_version = APP_VERSION.to_string();
    if ledger.history.is_empty() && ledger.desired_version != APP_VERSION {
        ledger.desired_version = APP_VERSION.to_string();
    }
    let real: Vec<&LanMachine> = cs.machines.iter().filter(|m| m.connection_type == "real_lan").collect();
    let excluded = cs.machines.len() - real.len();
    let (mut synced, mut outdated, mut rolling_back, mut offline) = (0, 0, 0, 0);
    let machines_json: Vec<Value> = real
        .iter()
        .map(|m| {
            let cur = m.app_version.as_deref().unwrap_or(APP_VERSION);
            let ov = ledger.machine_overrides.get(&m.id);
            let desired = ov.map(|o| o.target_version.as_str()).unwrap_or(&ledger.desired_version);
            let status = if m.status == "offline" {
                offline += 1; "offline"
            } else if ov.map(|o| o.status == "rolling_back").unwrap_or(false) {
                rolling_back += 1; "rolling_back"
            } else if cur == desired {
                synced += 1; "synced"
            } else {
                outdated += 1; "outdated"
            };
            json!({
                "machineId": m.id, "machineName": m.name, "os": m.os, "gpuName": m.gpu_name,
                "currentVersion": cur, "desiredVersion": desired, "status": status, "lastHeartbeat": m.last_heartbeat,
            })
        })
        .collect();
    json!({
        "masterVersion": APP_VERSION,
        "desiredVersion": ledger.desired_version,
        "previousStableVersion": ledger.previous_stable_version,
        "machines": machines_json,
        "summary": {
            "totalReal": real.len(), "synced": synced, "outdated": outdated,
            "rollingBack": rolling_back, "offline": offline, "excludedCount": excluded,
        },
        "excludedCount": excluded,
        "history": ledger.history,
    })
}

pub async fn get_releases(State(state): State<Arc<AppState>>) -> Json<Value> {
    let cs = state.load_cluster_state();
    Json(build_release_response(&cs))
}

pub async fn deploy_release(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Json<Value> {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    let mut ledger = current_ledger(&cs);
    let target = body["targetVersion"].as_str().unwrap_or(APP_VERSION).trim_start_matches('v').to_string();
    let prev = ledger.desired_version.clone();
    ledger.previous_stable_version = prev.clone();
    ledger.desired_version = target.clone();
    ledger.machine_overrides.clear();
    ledger.history.insert(0, ClusterReleaseAuditEntry {
        id: format!("rel_{}", &uuid::Uuid::new_v4().simple().to_string()[..8]),
        action: "deploy".into(),
        target_version: target.clone(),
        previous_version: prev,
        machine_id: None,
        machine_name: None,
        note: body["note"].as_str().unwrap_or("").to_string(),
        timestamp: Utc::now().to_rfc3339(),
    });
    cs.release_ledger = Some(ledger);
    let _ = state.save_cluster_state(&cs);
    Json(build_release_response(&cs))
}

pub async fn rollback_release(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Json<Value> {
    let _g = state.cluster_lock.write().await;
    let mut cs = state.load_cluster_state();
    let mut ledger = current_ledger(&cs);
    let target = ledger.previous_stable_version.clone();
    let prev = ledger.desired_version.clone();
    let mid = body["machineId"].as_str().filter(|s| !s.is_empty()).map(|s| s.to_string());
    if let Some(ref id) = mid {
        ledger.machine_overrides.insert(id.clone(), MachineReleaseOverride {
            target_version: target.clone(),
            status: "rolling_back".into(),
            updated_at: Utc::now().to_rfc3339(),
        });
    } else {
        ledger.desired_version = target.clone();
    }
    ledger.history.insert(0, ClusterReleaseAuditEntry {
        id: format!("rb_{}", &uuid::Uuid::new_v4().simple().to_string()[..8]),
        action: "rollback".into(),
        target_version: target,
        previous_version: prev,
        machine_id: mid,
        machine_name: None,
        note: body["reason"].as_str().unwrap_or("").to_string(),
        timestamp: Utc::now().to_rfc3339(),
    });
    cs.release_ledger = Some(ledger);
    let _ = state.save_cluster_state(&cs);
    Json(build_release_response(&cs))
}
