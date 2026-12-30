use axum::Json;

use crate::state::APP_VERSION;

pub async fn get_openapi_json() -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "openapi": "3.1.0",
        "info": {
            "title": "Lemon AI Studio API",
            "version": APP_VERSION,
            "description": "Lean Rust + Tauri v2 control plane with SQLite WAL/FTS5, mDNS discovery, Ed25519 6-digit PIN pairing, and full-duplex WebSocket LAN orchestration."
        },
        "paths": {
            "/api/v1/health": { "get": { "summary": "Server health & LAN protocol status" } },
            "/api/v1/cluster/ws": { "get": { "summary": "Full-duplex WebSocket LAN worker control plane" } },
            "/api/v1/cluster/discovered": { "get": { "summary": "mDNS discovered _lemon._tcp.local. peers" } },
            "/api/v1/pair/pin": { "post": { "summary": "Generate one-time 6-digit pairing PIN (5m TTL)" } },
            "/api/v1/pair/request": { "post": { "summary": "Ed25519 signed pairing handshake" } },
            "/api/v1/pair/devices": { "get": { "summary": "List paired worker devices" } },
            "/api/v1/pair/devices/{deviceId}": { "delete": { "summary": "Revoke a paired device and drop WS" } },
            "/api/v1/llm/pool": { "get": { "summary": "LAN local Ollama/LM Studio token pool status" } },
            "/api/v1/llm/models": { "get": { "summary": "OpenAI-compatible list of LAN worker local models" } },
            "/api/v1/llm/chat/completions": { "post": { "summary": "OpenAI-compatible LAN inference gateway" } },
            "/api/v1/remote/policy": { "get": { "summary": "Read opt-in remote screen/GUI/token policy" }, "post": { "summary": "Update opt-in remote policy" } },
            "/api/v1/remote/{machineId}/screenshot": { "post": { "summary": "On-demand JPEG screenshot (opt-in)" } },
            "/api/v1/remote/{machineId}/gui-action": { "post": { "summary": "Execute validated GUI action (opt-in)" } },
            "/api/v1/remote/{machineId}/plan-step": { "post": { "summary": "Vision model plans next GUI step" } },
            "/api/ai/status": { "get": { "summary": "Unified AI Hive brain status" } },
            "/api/ai/chat/stream": { "post": { "summary": "SSE streaming chat" } },
            "/api/ai/cowork-stream": { "post": { "summary": "SSE multi-agent cowork stream" } },
            "/api/cluster/state": { "get": { "summary": "Cluster nodes, jobs, and autopilot rules" } },
            "/api/cluster/releases": { "get": { "summary": "Version reconciliation across real LAN nodes" } },
            "/api/agent-spaces": { "get": { "summary": "List per-agent SQLite workspace summaries" } },
            "/api/battle-reports": { "get": { "summary": "List battle reports" }, "post": { "summary": "Save battle report" } },
            "/api/opportunities": { "get": { "summary": "List Explore & Earn opportunities" } },
            "/api/radar/scan": { "post": { "summary": "SSRF-guarded public bounty/RSS scan" } },
            "/api/plaza/posts": { "get": { "summary": "List Lemon Plaza posts" }, "post": { "summary": "Create/like/comment" } },
            "/api/mcp": { "post": { "summary": "JSON-RPC 2.0 MCP server (FTS5 memory tools)" } },
            "/api/actions": { "get": { "summary": "List sandboxed action proposals" } },
            "/api/push/test": { "post": { "summary": "Test multi-channel webhook push" } },
            "/api/settings": { "get": { "summary": "Masked runtime settings" }, "post": { "summary": "Save runtime settings" } }
        }
    }))
}
