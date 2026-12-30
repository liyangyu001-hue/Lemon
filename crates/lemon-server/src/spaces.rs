use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use lemon_protocol::security::{extract_json_object, sanitize_agent_id, sanitize_workspace_file_name};
use lemon_protocol::types::{AgentMemoryItem, AgentSkillItem};
use serde_json::{json, Value};

use crate::ai::generate_text_unified;
use crate::state::AppState;

fn ensure_seeded(state: &AppState, agent_id: &str, name: &str, role: &str, dept: &str) {
    if state.db.agent_space_exists(agent_id) {
        return;
    }
    let now = Utc::now().to_rfc3339();
    let display = if name.is_empty() { agent_id } else { name };
    let mem = AgentMemoryItem {
        id: format!("mem_{agent_id}_init"),
        title: format!("{display} 的工作准则"),
        content: format!("作为 {dept} 的 {role}，保持结论清晰、可验证，并把高复用经验沉淀至专属长期记忆。"),
        category: "preference".into(),
        pinned: true,
        tags: vec!["初始化".into()],
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    let sk = AgentSkillItem {
        id: format!("sk_{agent_id}_init"),
        name: "专项任务执行".into(),
        description: format!("{display} 的默认工作流技能"),
        trigger: "执行分派任务时".into(),
        instructions: "先明确目标与约束，再给出步骤化交付方案与验收建议。".into(),
        enabled: true,
        created_at: now.clone(),
        updated_at: now,
    };
    let _ = state.db.upsert_memory(agent_id, &mem);
    let _ = state.db.upsert_skill(agent_id, &sk);
    let _ = state.db.upsert_file(
        agent_id,
        "README.md",
        &format!("# {display} 专属工作空间\n\n- 岗位：{role}\n- 部门：{dept}\n- 存储：SQLite WAL + FTS5\n"),
    );
}

pub async fn list_spaces(State(state): State<Arc<AppState>>) -> Json<Value> {
    Json(json!({ "summaries": state.db.list_agent_space_summaries() }))
}

pub async fn get_space(
    State(state): State<Arc<AppState>>,
    Path(raw_id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Json<Value> {
    let agent_id = sanitize_agent_id(&raw_id);
    ensure_seeded(
        &state,
        &agent_id,
        q.get("name").map(|s| s.as_str()).unwrap_or(""),
        q.get("role").map(|s| s.as_str()).unwrap_or("智能体成员"),
        q.get("department").map(|s| s.as_str()).unwrap_or("通用协作部"),
    );
    Json(json!({ "space": state.db.get_agent_space(&agent_id) }))
}

pub async fn create_memory(
    State(state): State<Arc<AppState>>,
    Path(raw_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let agent_id = sanitize_agent_id(&raw_id);
    let title = body["title"].as_str().unwrap_or("").trim().to_string();
    let content = body["content"].as_str().unwrap_or("").trim().to_string();
    if title.is_empty() || content.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "标题与内容不能为空" }))).into_response();
    }
    let now = Utc::now().to_rfc3339();
    let mem = AgentMemoryItem {
        id: format!("mem_{}", uuid::Uuid::new_v4().simple()),
        title,
        content,
        category: body["category"].as_str().unwrap_or("fact").to_string(),
        pinned: body["pinned"].as_bool().unwrap_or(false),
        tags: body["tags"]
            .as_array()
            .map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default(),
        created_at: now.clone(),
        updated_at: now,
    };
    if let Err(e) = state.db.upsert_memory(&agent_id, &mem) {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response();
    }
    Json(json!({ "space": state.db.get_agent_space(&agent_id), "memory": mem })).into_response()
}

pub async fn update_memory(
    State(state): State<Arc<AppState>>,
    Path((raw_id, mem_id)): Path<(String, String)>,
    Json(body): Json<Value>,
) -> Response {
    let agent_id = sanitize_agent_id(&raw_id);
    let snap = state.db.get_agent_space(&agent_id);
    let Some(mut mem) = snap.memories.into_iter().find(|m| m.id == mem_id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "记忆不存在" }))).into_response();
    };
    if let Some(t) = body["title"].as_str() { mem.title = t.to_string(); }
    if let Some(c) = body["content"].as_str() { mem.content = c.to_string(); }
    if let Some(cat) = body["category"].as_str() { mem.category = cat.to_string(); }
    if let Some(p) = body["pinned"].as_bool() { mem.pinned = p; }
    if let Some(tags) = body["tags"].as_array() {
        mem.tags = tags.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
    }
    mem.updated_at = Utc::now().to_rfc3339();
    let _ = state.db.upsert_memory(&agent_id, &mem);
    Json(json!({ "space": state.db.get_agent_space(&agent_id) })).into_response()
}

pub async fn delete_memory(
    State(state): State<Arc<AppState>>,
    Path((raw_id, mem_id)): Path<(String, String)>,
) -> Json<Value> {
    let agent_id = sanitize_agent_id(&raw_id);
    let _ = state.db.delete_memory(&agent_id, &mem_id);
    Json(json!({ "space": state.db.get_agent_space(&agent_id) }))
}

pub async fn create_skill(
    State(state): State<Arc<AppState>>,
    Path(raw_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let agent_id = sanitize_agent_id(&raw_id);
    let name = body["name"].as_str().unwrap_or("").trim().to_string();
    if name.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "技能名称不能为空" }))).into_response();
    }
    let now = Utc::now().to_rfc3339();
    let sk = AgentSkillItem {
        id: format!("sk_{}", uuid::Uuid::new_v4().simple()),
        name,
        description: body["description"].as_str().unwrap_or("").to_string(),
        trigger: body["trigger"].as_str().unwrap_or("").to_string(),
        instructions: body["instructions"].as_str().unwrap_or("").to_string(),
        enabled: body["enabled"].as_bool().unwrap_or(true),
        created_at: now.clone(),
        updated_at: now,
    };
    let _ = state.db.upsert_skill(&agent_id, &sk);
    Json(json!({ "space": state.db.get_agent_space(&agent_id), "skill": sk })).into_response()
}

pub async fn update_skill(
    State(state): State<Arc<AppState>>,
    Path((raw_id, sk_id)): Path<(String, String)>,
    Json(body): Json<Value>,
) -> Response {
    let agent_id = sanitize_agent_id(&raw_id);
    let snap = state.db.get_agent_space(&agent_id);
    let Some(mut sk) = snap.skills.into_iter().find(|s| s.id == sk_id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "技能不存在" }))).into_response();
    };
    if let Some(n) = body["name"].as_str() { sk.name = n.to_string(); }
    if let Some(d) = body["description"].as_str() { sk.description = d.to_string(); }
    if let Some(t) = body["trigger"].as_str() { sk.trigger = t.to_string(); }
    if let Some(i) = body["instructions"].as_str() { sk.instructions = i.to_string(); }
    if let Some(e) = body["enabled"].as_bool() { sk.enabled = e; }
    sk.updated_at = Utc::now().to_rfc3339();
    let _ = state.db.upsert_skill(&agent_id, &sk);
    Json(json!({ "space": state.db.get_agent_space(&agent_id) })).into_response()
}

pub async fn delete_skill(
    State(state): State<Arc<AppState>>,
    Path((raw_id, sk_id)): Path<(String, String)>,
) -> Json<Value> {
    let agent_id = sanitize_agent_id(&raw_id);
    let _ = state.db.delete_skill(&agent_id, &sk_id);
    Json(json!({ "space": state.db.get_agent_space(&agent_id) }))
}

pub async fn save_file(
    State(state): State<Arc<AppState>>,
    Path((raw_id, raw_name)): Path<(String, String)>,
    Json(body): Json<Value>,
) -> Response {
    let agent_id = sanitize_agent_id(&raw_id);
    let Some(safe_name) = sanitize_workspace_file_name(&raw_name) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "非法文件名（仅支持 .md/.txt/.json 且禁止路径穿越）" }))).into_response();
    };
    let content = body["content"].as_str().unwrap_or("");
    match state.db.upsert_file(&agent_id, &safe_name, content) {
        Ok(file) => Json(json!({ "space": state.db.get_agent_space(&agent_id), "file": file })).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

pub async fn delete_file(
    State(state): State<Arc<AppState>>,
    Path((raw_id, raw_name)): Path<(String, String)>,
) -> Json<Value> {
    let agent_id = sanitize_agent_id(&raw_id);
    if let Some(safe_name) = sanitize_workspace_file_name(&raw_name) {
        let _ = state.db.delete_file(&agent_id, &safe_name);
    }
    Json(json!({ "space": state.db.get_agent_space(&agent_id) }))
}

pub async fn distill_skill(
    State(state): State<Arc<AppState>>,
    Path(raw_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let agent_id = sanitize_agent_id(&raw_id);
    let content = body["content"].as_str().unwrap_or("").trim();
    if content.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "待提炼内容不能为空" }))).into_response();
    }
    let hint = body["sourceHint"].as_str().unwrap_or("");
    let prompt = format!("请将以下经验提炼为一个可复用技能 JSON：{{\"name\":\"...\",\"description\":\"...\",\"trigger\":\"...\",\"instructions\":\"...\"}}\n来源：{hint}\n内容：{content}");
    let parsed = match generate_text_unified(&state, "你是技能提炼专家。", &prompt, &[], None, None, 0.3).await {
        Ok((text, _)) => extract_json_object(&text),
        Err(_) => None,
    };
    let now = Utc::now().to_rfc3339();
    let sk = AgentSkillItem {
        id: format!("sk_{}", uuid::Uuid::new_v4().simple()),
        name: parsed
            .as_ref()
            .and_then(|v| v["name"].as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("提炼技能")
            .to_string(),
        description: parsed
            .as_ref()
            .and_then(|v| v["description"].as_str())
            .unwrap_or("从协作记录自动提炼")
            .to_string(),
        trigger: parsed
            .as_ref()
            .and_then(|v| v["trigger"].as_str())
            .unwrap_or("遇到类似任务时")
            .to_string(),
        instructions: parsed
            .as_ref()
            .and_then(|v| v["instructions"].as_str())
            .unwrap_or(content)
            .to_string(),
        enabled: true,
        created_at: now.clone(),
        updated_at: now,
    };
    let _ = state.db.upsert_skill(&agent_id, &sk);
    let total = state.db.get_agent_space(&agent_id).skills.len();
    Json(json!({ "skill": sk, "totalSkills": total })).into_response()
}
