pub mod ai;
pub mod autonomy;
pub mod cluster;
pub mod db;
pub mod desktop;
pub mod harness;
pub mod mcp;
pub mod mdns;
pub mod openapi;
pub mod push;
pub mod radar_plaza;
pub mod remote;
pub mod reports;
pub mod sandbox;
pub mod settings;
pub mod spaces;
pub mod state;
pub mod static_files;
pub mod tools;

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

use axum::extract::State;
use axum::routing::{delete, get, patch, post, put};
use axum::{Json, Router};
use lemon_protocol::identity::DeviceIdentity;
use serde_json::json;
use tokio::sync::oneshot;
use tower_http::cors::{Any, CorsLayer};
use tower_http::limit::RequestBodyLimitLayer;

use crate::db::Database;
use crate::state::{AppState, APP_VERSION};

#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub host: String,
    pub port: u16,
    pub data_dir: PathBuf,
    pub dist_dir: Option<PathBuf>,
    pub enable_mdns: bool,
    pub desktop_bridge_secret: String,
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            host: "0.0.0.0".into(),
            port: 3000,
            data_dir: PathBuf::from("./data"),
            dist_dir: Some(PathBuf::from("./dist")),
            enable_mdns: true,
            desktop_bridge_secret: uuid::Uuid::new_v4().simple().to_string(),
        }
    }
}

pub struct ServerHandle {
    pub port: u16,
    pub state: Arc<AppState>,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

impl ServerHandle {
    pub fn shutdown(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        self.state.db.checkpoint();
    }
}

async fn health_handler(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    let ws_count = state.live_ws_workers.read().await.len();
    let net = state.network_info();
    Json(json!({
        "ok": true,
        "status": "ok",
        "version": APP_VERSION,
        "engine": "rust-axum",
        "db": "sqlite-wal",
        "protocolVersion": lemon_protocol::PROTOCOL_VERSION,
        "masterDeviceId": state.identity.device_id,
        "mdnsActive": state.mdns_enabled(),
        "wsConnectedWorkers": ws_count,
        "uptimeSecs": state.started_at.elapsed().as_secs(),
        "primaryUrl": net.primary_url,
    }))
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    Router::new()
        // Health & OpenAPI
        .route("/api/health", get(health_handler))
        .route("/api/v1/health", get(health_handler))
        .route("/api/v1/openapi.json", get(openapi::get_openapi_json))
        // Standard LAN Protocol v1 (WebSocket, mDNS discovery, Ed25519 6-digit PIN pairing)
        .route("/api/v1/cluster/ws", get(cluster::cluster_ws_handler))
        .route("/api/v1/cluster/discovered", get(cluster::get_discovered_peers))
        // v0.2.1 LAN Local Token Pool (OpenAI-compatible) & Opt-In Remote Screen / GUI Operator
        .route("/api/v1/llm/pool", get(remote::get_llm_pool))
        .route("/api/v1/llm/models", get(remote::list_openai_models))
        .route("/api/v1/llm/chat/completions", post(remote::openai_chat_completions))
        .route("/v1/models", get(remote::list_openai_models))
        .route("/v1/chat/completions", post(remote::openai_chat_completions))
        .route("/api/v1/remote/policy", get(remote::get_remote_policy).post(remote::save_remote_policy))
        .route("/api/v1/remote/{machine_id}/screenshot", post(remote::capture_remote_screenshot))
        .route("/api/v1/remote/{machine_id}/gui-action", post(remote::execute_remote_gui_action))
        .route("/api/v1/remote/{machine_id}/plan-step", post(remote::plan_remote_gui_step))
        // v0.3.0 Autonomous Agent Harness & OODA Standing Orders
        .route("/api/v1/harness/runs", get(harness::list_runs).post(harness::start_run))
        .route("/api/v1/harness/runs/{run_id}", get(harness::get_run))
        .route("/api/v1/harness/runs/{run_id}/stream", get(harness::stream_run))
        .route("/api/v1/harness/runs/{run_id}/approve", post(harness::approve_run))
        .route("/api/v1/harness/runs/{run_id}/reject", post(harness::reject_run))
        .route("/api/v1/harness/runs/{run_id}/cancel", post(harness::cancel_run))
        .route("/api/v1/autonomy/status", get(autonomy::get_autonomy_status))
        .route("/api/v1/autonomy/orders", get(autonomy::list_orders).post(autonomy::create_order))
        .route("/api/v1/autonomy/orders/{id}", patch(autonomy::update_order).delete(autonomy::delete_order))
        .route("/api/v1/autonomy/orders/{id}/trigger", post(autonomy::trigger_order))
        .route("/api/v1/pair/pin", post(cluster::create_pairing_pin))
        .route("/api/v1/pair/request", post(cluster::submit_pair_request))
        .route("/api/v1/pair/devices", get(cluster::list_paired_devices))
        .route("/api/v1/pair/devices/{device_id}", delete(cluster::revoke_device))
        .route("/api/v1/pair/devices/{device_id}/revoke", post(cluster::revoke_device))
        // Desktop loopback bridge
        .route("/api/v1/desktop/info", get(desktop::get_desktop_info))
        .route("/api/v1/desktop/config", get(desktop::get_desktop_config).post(desktop::save_desktop_config))
        .route("/api/v1/desktop/auto-launch", post(desktop::set_desktop_autolaunch))
        .route("/api/v1/desktop/worker-status", get(desktop::get_desktop_worker_status))
        .route("/api/v1/desktop/open-path", post(desktop::desktop_open_path))
        // AI Hive & Streaming
        .route("/api/ai/status", get(ai::get_ai_status))
        .route("/api/hive/providers", get(ai::get_hive_providers))
        .route("/api/hive/discover-local", get(ai::discover_local_models))
        .route("/api/ai/chat", post(ai::ai_chat))
        .route("/api/ai/chat/stream", post(ai::ai_chat_stream))
        .route("/api/ai/note-assist", post(ai::note_assist))
        .route("/api/ai/schedule-assist", post(ai::schedule_assist))
        .route("/api/ai/agent-run", post(ai::agent_run))
        .route("/api/ai/auto-assign", post(ai::auto_assign))
        .route("/api/ai/cowork-turn", post(ai::cowork_turn))
        .route("/api/ai/cowork-stream", post(ai::cowork_stream))
        .route("/api/ai/workflow-step", post(ai::workflow_step))
        // Settings
        .route("/api/settings", get(settings::get_settings).post(settings::save_settings))
        // Gateway & Push
        .route("/api/gateway/ping", post(push::gateway_ping))
        .route("/api/gateway/dispatch", post(push::gateway_dispatch))
        .route("/api/push/test", post(push::push_test))
        .route("/api/push/daily-brief", post(push::push_daily_brief))
        // Cluster (legacy parity + WS dispatch)
        .route("/api/cluster/network-info", get(cluster::get_network_info))
        .route("/api/cluster/worker/script", get(cluster::get_worker_script))
        .route("/api/cluster/state", get(cluster::get_cluster_state))
        .route("/api/cluster/quick-dispatch", post(cluster::quick_dispatch))
        .route("/api/cluster/jobs", post(cluster::create_job))
        .route("/api/cluster/jobs/{id}/run", post(cluster::run_job))
        .route("/api/cluster/jobs/{id}/approve", post(cluster::approve_job))
        .route("/api/cluster/jobs/{id}/reject", post(cluster::reject_job))
        .route("/api/cluster/ai-plan", post(cluster::ai_plan_cluster))
        .route("/api/cluster/nodes", post(cluster::add_node))
        .route("/api/cluster/nodes/{id}", patch(cluster::update_node).delete(cluster::delete_node))
        .route("/api/cluster/autopilot", get(cluster::list_autopilot).post(cluster::create_autopilot))
        .route("/api/cluster/autopilot/{id}", patch(cluster::update_autopilot).delete(cluster::delete_autopilot))
        .route("/api/cluster/autopilot/{id}/trigger", post(cluster::trigger_autopilot))
        .route("/api/cluster/worker/register", post(cluster::worker_register))
        .route("/api/cluster/worker/heartbeat", post(cluster::worker_heartbeat))
        .route("/api/cluster/worker/poll", post(cluster::worker_poll))
        .route("/api/cluster/worker/report", post(cluster::worker_report))
        .route("/api/cluster/releases", get(cluster::get_releases))
        .route("/api/cluster/releases/deploy", post(cluster::deploy_release))
        .route("/api/cluster/releases/rollback", post(cluster::rollback_release))
        // Agent Spaces (SQLite WAL + FTS5)
        .route("/api/agent-spaces", get(spaces::list_spaces))
        .route("/api/agent-spaces/{agent_id}", get(spaces::get_space))
        .route("/api/agent-spaces/{agent_id}/memories", post(spaces::create_memory))
        .route("/api/agent-spaces/{agent_id}/memories/{memory_id}", patch(spaces::update_memory).delete(spaces::delete_memory))
        .route("/api/agent-spaces/{agent_id}/skills", post(spaces::create_skill))
        .route("/api/agent-spaces/{agent_id}/skills/{skill_id}", patch(spaces::update_skill).delete(spaces::delete_skill))
        .route("/api/agent-spaces/{agent_id}/files/{file_name}", put(spaces::save_file).delete(spaces::delete_file))
        .route("/api/agent-spaces/{agent_id}/distill-skill", post(spaces::distill_skill))
        // Battle Reports & Share HTML
        .route("/api/battle-reports", get(reports::list_reports).post(reports::save_report))
        .route("/api/battle-reports/{id}", patch(reports::update_report).delete(reports::delete_report))
        .route("/share/report/{id}", get(reports::share_report_html))
        // Explore & Earn Radar + Lemon Plaza
        .route("/api/opportunities", get(radar_plaza::list_opportunities).post(radar_plaza::save_opportunity))
        .route("/api/opportunities/{id}", patch(radar_plaza::update_opportunity).delete(radar_plaza::delete_opportunity))
        .route("/api/radar/scan", post(radar_plaza::scan_radar))
        .route("/api/radar/learn", post(radar_plaza::learn_radar_item))
        .route("/api/radar/pitch", post(radar_plaza::pitch_opportunity))
        .route("/api/plaza/posts", get(radar_plaza::get_plaza_posts).post(radar_plaza::plaza_action))
        .route("/api/plaza/tick", post(radar_plaza::plaza_tick))
        .route("/api/plaza/promote-skill", post(radar_plaza::promote_plaza_skill))
        // MCP & Export
        .route("/api/mcp", post(mcp::handle_mcp))
        .route("/api/mcp/export", get(mcp::export_mcp_rules))
        // Sandboxed Action Workbench
        .route("/api/actions", get(sandbox::list_actions))
        .route("/api/actions/propose", post(sandbox::propose_action))
        .route("/api/actions/plan", post(sandbox::plan_actions))
        .route("/api/actions/{id}", delete(sandbox::delete_action))
        .route("/api/actions/{id}/approve", post(sandbox::approve_action))
        .route("/api/actions/{id}/reject", post(sandbox::reject_action))
        // Static assets + SPA fallback + strict JSON 404 for unknown /api/*
        .fallback(static_files::serve_static_or_spa)
        .layer(RequestBodyLimitLayer::new(10 * 1024 * 1024))
        .layer(cors)
        .with_state(state)
}

pub async fn start_server(cfg: ServerConfig) -> Result<ServerHandle, String> {
    let _ = dotenvy::dotenv();
    let db = Arc::new(Database::open(&cfg.data_dir)?);
    let id_path = cfg.data_dir.join("device-identity.json");
    let identity = DeviceIdentity::load_or_create(&id_path)
        .map_err(|e| format!("load master device identity failed: {e}"))?;

    let addr_str = format!("{}:{}", cfg.host, cfg.port);
    let listener = tokio::net::TcpListener::bind(&addr_str)
        .await
        .map_err(|e| format!("bind {addr_str} failed: {e}"))?;
    let bound_port = listener.local_addr().map_err(|e| e.to_string())?.port();

    let state = Arc::new(AppState::new(
        db,
        identity,
        cfg.data_dir.clone(),
        cfg.dist_dir.clone(),
        bound_port,
        cfg.desktop_bridge_secret.clone(),
    ));

    if cfg.enable_mdns {
        mdns::spawn_mdns_service(state.clone());
    }

    // Sweep any stale non-WS legacy real_lan machines at boot and every 30s
    cluster::sweep_stale_real_machines(&state).await;
    autonomy::spawn_autonomy_daemon(state.clone());
    let sweep_state = state.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(30));
        interval.tick().await;
        loop {
            interval.tick().await;
            let _ = cluster::sweep_stale_real_machines(&sweep_state).await;
        }
    });

    let router = build_router(state.clone());
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

    tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        })
        .await;
    });

    Ok(ServerHandle {
        port: bound_port,
        state,
        shutdown_tx: Some(shutdown_tx),
    })
}
