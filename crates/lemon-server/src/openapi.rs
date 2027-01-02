use axum::Json;
use serde_json::{json, Map, Value};

use crate::state::APP_VERSION;

fn add_path(paths: &mut Map<String, Value>, route: &str, spec: Value) {
    paths.insert(route.to_string(), spec);
}

pub async fn get_openapi_json() -> Json<Value> {
    let mut paths = Map::new();
    add_path(&mut paths, "/api/v1/health", json!({ "get": { "summary": "Server health & LAN protocol status" } }));
    add_path(&mut paths, "/api/v1/cluster/ws", json!({ "get": { "summary": "Full-duplex WebSocket LAN worker control plane" } }));
    add_path(&mut paths, "/api/v1/cluster/discovered", json!({ "get": { "summary": "mDNS discovered _lemon._tcp.local. peers" } }));
    add_path(&mut paths, "/api/v1/pair/pin", json!({ "post": { "summary": "Generate one-time 6-digit pairing PIN (5m TTL)" } }));
    add_path(&mut paths, "/api/v1/pair/request", json!({ "post": { "summary": "Ed25519 signed pairing handshake" } }));
    add_path(&mut paths, "/api/v1/pair/devices", json!({ "get": { "summary": "List paired worker devices" } }));
    add_path(&mut paths, "/api/v1/pair/devices/{deviceId}", json!({ "delete": { "summary": "Revoke a paired device and drop WS" } }));
    add_path(&mut paths, "/api/v1/llm/pool", json!({ "get": { "summary": "LAN local Ollama/LM Studio token pool status" } }));
    add_path(&mut paths, "/api/v1/llm/models", json!({ "get": { "summary": "OpenAI-compatible list of LAN worker local models" } }));
    add_path(&mut paths, "/api/v1/llm/chat/completions", json!({ "post": { "summary": "OpenAI-compatible LAN inference gateway" } }));
    add_path(&mut paths, "/api/v1/remote/policy", json!({ "get": { "summary": "Read opt-in remote screen/GUI/token policy" }, "post": { "summary": "Update opt-in remote policy" } }));
    add_path(&mut paths, "/api/v1/remote/{machineId}/screenshot", json!({ "post": { "summary": "On-demand JPEG screenshot (opt-in)" } }));
    add_path(&mut paths, "/api/v1/remote/{machineId}/gui-action", json!({ "post": { "summary": "Execute validated GUI action (opt-in)" } }));
    add_path(&mut paths, "/api/v1/remote/{machineId}/plan-step", json!({ "post": { "summary": "Vision model plans next GUI step" } }));
    add_path(&mut paths, "/api/v1/harness/runs", json!({ "get": { "summary": "List autonomous harness runs" }, "post": { "summary": "Start a new autonomous harness run" } }));
    add_path(&mut paths, "/api/v1/harness/runs/{runId}", json!({ "get": { "summary": "Get harness run record and execution steps" } }));
    add_path(&mut paths, "/api/v1/harness/runs/{runId}/stream", json!({ "get": { "summary": "SSE live stream of harness execution steps" } }));
    add_path(&mut paths, "/api/v1/harness/runs/{runId}/approve", json!({ "post": { "summary": "Approve pending L0/L2 harness tool gate" } }));
    add_path(&mut paths, "/api/v1/harness/runs/{runId}/reject", json!({ "post": { "summary": "Reject pending L0/L2 harness tool gate" } }));
    add_path(&mut paths, "/api/v1/harness/runs/{runId}/cancel", json!({ "post": { "summary": "Cancel an active or waiting harness run" } }));
    add_path(&mut paths, "/api/v1/autonomy/status", json!({ "get": { "summary": "Get OODA autonomy daemon status and daily budget" } }));
    add_path(&mut paths, "/api/v1/autonomy/orders", json!({ "get": { "summary": "List standing orders" }, "post": { "summary": "Create a new standing order" } }));
    add_path(&mut paths, "/api/v1/autonomy/orders/{id}", json!({ "patch": { "summary": "Update a standing order" }, "delete": { "summary": "Delete a standing order" } }));
    add_path(&mut paths, "/api/v1/autonomy/orders/{id}/trigger", json!({ "post": { "summary": "Manually run OODA triage on a standing order" } }));
    add_path(&mut paths, "/api/ai/status", json!({ "get": { "summary": "Unified AI Hive brain status" } }));
    add_path(&mut paths, "/api/ai/chat/stream", json!({ "post": { "summary": "SSE streaming chat" } }));
    add_path(&mut paths, "/api/ai/cowork-stream", json!({ "post": { "summary": "SSE multi-agent cowork stream" } }));
    add_path(&mut paths, "/api/cluster/state", json!({ "get": { "summary": "Cluster nodes, jobs, and autopilot rules" } }));
    add_path(&mut paths, "/api/cluster/releases", json!({ "get": { "summary": "Version reconciliation across real LAN nodes" } }));
    add_path(&mut paths, "/api/agent-spaces", json!({ "get": { "summary": "List per-agent SQLite workspace summaries" } }));
    add_path(&mut paths, "/api/battle-reports", json!({ "get": { "summary": "List battle reports" }, "post": { "summary": "Save battle report" } }));
    add_path(&mut paths, "/api/opportunities", json!({ "get": { "summary": "List Explore & Earn opportunities" } }));
    add_path(&mut paths, "/api/radar/scan", json!({ "post": { "summary": "SSRF-guarded public bounty/RSS scan" } }));
    add_path(&mut paths, "/api/plaza/posts", json!({ "get": { "summary": "List Lemon Plaza posts" }, "post": { "summary": "Create/like/comment" } }));
    add_path(&mut paths, "/api/mcp", json!({ "post": { "summary": "JSON-RPC 2.0 MCP server (FTS5 memory tools)" } }));
    add_path(&mut paths, "/api/actions", json!({ "get": { "summary": "List sandboxed action proposals" } }));
    add_path(&mut paths, "/api/push/test", json!({ "post": { "summary": "Test multi-channel webhook push" } }));
    add_path(&mut paths, "/api/settings", json!({ "get": { "summary": "Masked runtime settings" }, "post": { "summary": "Save runtime settings" } }));

    Json(json!({
        "openapi": "3.1.0",
        "info": {
            "title": "Lemon AI Studio API",
            "version": APP_VERSION,
            "description": "Lean Rust + Tauri v2 control plane with SQLite WAL/FTS5, mDNS discovery, Ed25519 6-digit PIN pairing, full-duplex WebSocket LAN orchestration, and Autonomous Agent Harness."
        },
        "paths": Value::Object(paths)
    }))
}
