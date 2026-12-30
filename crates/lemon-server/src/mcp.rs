use std::sync::Arc;

use axum::extract::{Query, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use lemon_protocol::security::sanitize_agent_id;
use lemon_protocol::types::{AgentMemoryItem, OpportunityItem};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::state::{AppState, APP_VERSION};

fn tool_definitions() -> Value {
    json!([
        {
            "name": "lemon_search_memories",
            "description": "Search long-term memories across Lemon AI Studio fruit agents (SQLite FTS5).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "agentId": { "type": "string" },
                    "limit": { "type": "number" }
                }
            }
        },
        {
            "name": "lemon_list_skills",
            "description": "List enabled reusable skills stored in Lemon AI Studio agent workspaces.",
            "inputSchema": {
                "type": "object",
                "properties": { "agentId": { "type": "string" } }
            }
        },
        {
            "name": "lemon_add_memory",
            "description": "Persist a new long-term memory into a Lemon agent workspace.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "agentId": { "type": "string" },
                    "title": { "type": "string" },
                    "content": { "type": "string" },
                    "category": { "type": "string" },
                    "pinned": { "type": "boolean" }
                },
                "required": ["title", "content"]
            }
        },
        {
            "name": "lemon_list_opportunities",
            "description": "List tracked public coding bounties and forum finds from Lemon Explore & Earn Radar.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "status": { "type": "string" },
                    "limit": { "type": "number" }
                }
            }
        }
    ])
}

pub async fn handle_mcp(State(state): State<Arc<AppState>>, Json(req): Json<Value>) -> Response {
    let id = req.get("id").cloned().unwrap_or(Value::Null);
    let method = req["method"].as_str().unwrap_or("");
    match method {
        "initialize" => Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "protocolVersion": "2024-11-05",
                "serverInfo": { "name": "lemon-brain-rust", "version": APP_VERSION },
                "capabilities": { "tools": {} }
            }
        }))
        .into_response(),
        "notifications/initialized" => StatusCode::NO_CONTENT.into_response(),
        "tools/list" => Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": { "tools": tool_definitions() }
        }))
        .into_response(),
        "tools/call" => {
            let name = req["params"]["name"].as_str().unwrap_or("");
            let args = &req["params"]["arguments"];
            let out = match name {
                "lemon_search_memories" => {
                    let q = args["query"].as_str().unwrap_or("");
                    let aid = args["agentId"].as_str().filter(|s| !s.is_empty());
                    let limit = args["limit"].as_u64().unwrap_or(10).clamp(1, 50) as usize;
                    let hits: Vec<Value> = state
                        .db
                        .search_memories_fts(q, aid, limit)
                        .into_iter()
                        .map(|(agent_id, m)| json!({ "agentId": agent_id, "memory": m }))
                        .collect();
                    json!({ "count": hits.len(), "items": hits })
                }
                "lemon_list_skills" => {
                    let filter_aid = args["agentId"].as_str().filter(|s| !s.is_empty());
                    let ids = match filter_aid {
                        Some(a) => vec![sanitize_agent_id(a)],
                        None => state.db.list_agent_ids(),
                    };
                    let mut skills = Vec::new();
                    for aid in ids {
                        for sk in state.db.get_agent_space(&aid).skills {
                            if sk.enabled {
                                skills.push(json!({ "agentId": aid, "skill": sk }));
                            }
                        }
                    }
                    json!({ "count": skills.len(), "items": skills })
                }
                "lemon_add_memory" => {
                    let aid = sanitize_agent_id(args["agentId"].as_str().unwrap_or("agent_chief"));
                    let title = args["title"].as_str().unwrap_or("").trim().to_string();
                    let content = args["content"].as_str().unwrap_or("").trim().to_string();
                    if title.is_empty() || content.is_empty() {
                        return Json(json!({
                            "jsonrpc": "2.0", "id": id,
                            "error": { "code": -32602, "message": "title and content are required" }
                        }))
                        .into_response();
                    }
                    let now = Utc::now().to_rfc3339();
                    let mem = AgentMemoryItem {
                        id: format!("mem_{}", uuid::Uuid::new_v4().simple()),
                        title,
                        content,
                        category: args["category"].as_str().unwrap_or("fact").to_string(),
                        pinned: args["pinned"].as_bool().unwrap_or(false),
                        tags: vec!["mcp".into()],
                        created_at: now.clone(),
                        updated_at: now,
                    };
                    let _ = state.db.upsert_memory(&aid, &mem);
                    json!({ "saved": true, "agentId": aid, "memory": mem })
                }
                "lemon_list_opportunities" => {
                    let status = args["status"].as_str().unwrap_or("");
                    let limit = args["limit"].as_u64().unwrap_or(15).clamp(1, 100) as usize;
                    let items: Vec<OpportunityItem> = state
                        .db
                        .kv_get::<Vec<OpportunityItem>>("opportunities")
                        .unwrap_or_default()
                        .into_iter()
                        .filter(|o| status.is_empty() || o.status == status)
                        .take(limit)
                        .collect();
                    json!({ "count": items.len(), "items": items })
                }
                _ => {
                    return Json(json!({
                        "jsonrpc": "2.0", "id": id,
                        "error": { "code": -32601, "message": format!("Unknown tool: {name}") }
                    }))
                    .into_response();
                }
            };
            Json(json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": { "content": [{ "type": "text", "text": serde_json::to_string_pretty(&out).unwrap_or_default() }] }
            }))
            .into_response()
        }
        _ => Json(json!({
            "jsonrpc": "2.0", "id": id,
            "error": { "code": -32601, "message": format!("Method not found: {method}") }
        }))
        .into_response(),
    }
}

#[derive(Deserialize)]
pub struct ExportQuery {
    pub format: Option<String>,
}

pub async fn export_mcp_rules(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ExportQuery>,
) -> Response {
    let format = q.format.as_deref().unwrap_or("cursorrules");
    let ids = state.db.list_agent_ids();
    let mut mem_count = 0usize;
    let mut sk_count = 0usize;
    let spaces: Vec<_> = ids
        .iter()
        .map(|id| {
            let s = state.db.get_agent_space(id);
            mem_count += s.memories.len();
            sk_count += s.skills.iter().filter(|sk| sk.enabled).count();
            s
        })
        .collect();

    let (filename, mime, content) = match format {
        "json" => (
            "lemon-memory-export.json",
            "application/json; charset=utf-8",
            serde_json::to_string_pretty(&json!({
                "schema": "lemon.mcp-memory-export.v1",
                "exportedAt": Utc::now().to_rfc3339(),
                "agents": spaces,
            }))
            .unwrap_or_default(),
        ),
        "claudemd" | "cursorrules" => {
            let fname = if format == "claudemd" { "CLAUDE.md" } else { ".cursorrules" };
            let mut lines = vec![format!("# Lemon AI Studio — Shared Memories & Skills ({fname})"), String::new()];
            for sp in &spaces {
                if sp.memories.is_empty() && sp.skills.is_empty() { continue; }
                lines.push(format!("## {}", sp.agent_id));
                for m in sp.memories.iter().take(15) {
                    lines.push(format!("- **{}** ({}): {}", m.title, m.category, m.content.replace('\n', " ")));
                }
                for sk in sp.skills.iter().filter(|s| s.enabled).take(12) {
                    lines.push(format!("- Skill **{}** (`{}`): {}", sk.name, sk.trigger, sk.instructions.replace('\n', " ")));
                }
                lines.push(String::new());
            }
            (fname, if format == "claudemd" { "text/markdown; charset=utf-8" } else { "text/plain; charset=utf-8" }, lines.join("\n"))
        }
        _ => {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Unsupported export format" }))).into_response();
        }
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .body(
            json!({
                "filename": filename,
                "mimeType": mime,
                "content": content,
                "agentCount": spaces.len(),
                "memoryCount": mem_count,
                "skillCount": sk_count,
            })
            .to_string()
            .into(),
        )
        .unwrap()
}
