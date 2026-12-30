use std::sync::Arc;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use lemon_protocol::identity::hash_secret_hex;
use lemon_protocol::security::{
    assess_command_safety, compute_unified_line_diff, extract_json_object, resolve_sandboxed_path,
};
use lemon_protocol::types::ActionProposal;
use serde_json::{json, Value};

use crate::ai::generate_text_unified;
use crate::state::AppState;

fn load_proposals(state: &AppState) -> Vec<ActionProposal> {
    state.db.kv_get::<Vec<ActionProposal>>("action_proposals").unwrap_or_default()
}

fn save_proposals(state: &AppState, items: &[ActionProposal]) {
    let _ = state.db.kv_set("action_proposals", &items.to_vec());
}

fn response_with_proposals(state: &AppState, items: &[ActionProposal]) -> Value {
    json!({
        "workspaceRoot": state.action_workspace_root().to_string_lossy(),
        "proposals": items,
    })
}

pub async fn list_actions(State(state): State<Arc<AppState>>) -> Json<Value> {
    let items = load_proposals(&state);
    Json(response_with_proposals(&state, &items))
}

pub async fn propose_action(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let kind = body["kind"].as_str().unwrap_or("write_file");
    let root = state.action_workspace_root();
    let now = Utc::now().to_rfc3339();
    let title = body["title"].as_str().unwrap_or("沙箱草案").to_string();
    let rationale = body["rationale"].as_str().unwrap_or("").to_string();
    let agent_id = body["agentId"].as_str().unwrap_or("agent_chief").to_string();
    let agent_name = body["agentName"].as_str().unwrap_or("Lemon").to_string();

    let proposal = if kind == "run_command" {
        let cmd = body["command"].as_str().unwrap_or("").trim().to_string();
        let (safety, reasons) = assess_command_safety(&cmd);
        if safety == "blocked" {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": format!("高危命令已被拦截：{}", reasons.join("；")) })),
            )
                .into_response();
        }
        ActionProposal {
            id: format!("act_{}", uuid::Uuid::new_v4().simple()),
            kind: "run_command".into(),
            status: "pending_approval".into(),
            safety: safety.to_string(),
            safety_reasons: reasons,
            title,
            rationale,
            agent_id,
            agent_name,
            relative_path: None,
            content: None,
            diff_text: None,
            added_lines: None,
            removed_lines: None,
            command: Some(cmd),
            execution_output: None,
            base_content_hash: None,
            created_at: now,
            executed_at: None,
        }
    } else {
        let rel = body["relativePath"].as_str().unwrap_or("");
        let resolved = match resolve_sandboxed_path(&root, rel) {
            Ok(r) => r,
            Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
        };
        let old_content = std::fs::read_to_string(&resolved.absolute_path).unwrap_or_default();
        let new_content = body["content"].as_str().unwrap_or("").to_string();
        let (diff_text, added, removed) = compute_unified_line_diff(&old_content, &new_content, &resolved.safe_relative_path);
        let base_hash = hash_secret_hex(&old_content);
        ActionProposal {
            id: format!("act_{}", uuid::Uuid::new_v4().simple()),
            kind: "write_file".into(),
            status: "pending_approval".into(),
            safety: "safe".into(),
            safety_reasons: Vec::new(),
            title,
            rationale,
            agent_id,
            agent_name,
            relative_path: Some(resolved.safe_relative_path),
            content: Some(new_content),
            diff_text: Some(diff_text),
            added_lines: Some(added),
            removed_lines: Some(removed),
            command: None,
            execution_output: None,
            base_content_hash: Some(base_hash),
            created_at: now,
            executed_at: None,
        }
    };

    let mut items = load_proposals(&state);
    items.insert(0, proposal.clone());
    items.truncate(100);
    save_proposals(&state, &items);
    let mut resp = response_with_proposals(&state, &items);
    resp["proposal"] = json!(proposal);
    Json(resp).into_response()
}

pub async fn plan_actions(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let goal = body["goal"].as_str().unwrap_or("").trim();
    if goal.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "目标不能为空" }))).into_response();
    }
    let prompt = format!("为以下目标生成最多 2 个安全的沙箱文件草案 JSON：{{\"actions\":[{{\"kind\":\"write_file\",\"title\":\"...\",\"relativePath\":\"PLAN.md\",\"content\":\"...\",\"rationale\":\"...\"}}]}}\n目标：{goal}");
    let text = match generate_text_unified(&state, "你是安全沙箱架构师，仅输出相对路径。", &prompt, &[], None, None, 0.3).await {
        Ok((t, _)) => t,
        Err(e) => return (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    };
    let parsed = extract_json_object(&text).unwrap_or_else(|| json!({ "actions": [] }));
    let mut items = load_proposals(&state);
    let mut created = Vec::new();
    let mut skipped = Vec::new();
    let root = state.action_workspace_root();
    let now = Utc::now().to_rfc3339();
    for act in parsed["actions"].as_array().cloned().unwrap_or_default().into_iter().take(4) {
        let rel = act["relativePath"].as_str().unwrap_or("");
        match resolve_sandboxed_path(&root, rel) {
            Ok(resolved) => {
                let old = std::fs::read_to_string(&resolved.absolute_path).unwrap_or_default();
                let new_c = act["content"].as_str().unwrap_or("").to_string();
                let (diff, add, rem) = compute_unified_line_diff(&old, &new_c, &resolved.safe_relative_path);
                let p = ActionProposal {
                    id: format!("act_{}", uuid::Uuid::new_v4().simple()),
                    kind: "write_file".into(),
                    status: "pending_approval".into(),
                    safety: "safe".into(),
                    safety_reasons: Vec::new(),
                    title: act["title"].as_str().unwrap_or("AI 草案").to_string(),
                    rationale: act["rationale"].as_str().unwrap_or("").to_string(),
                    agent_id: "agent_cto".into(),
                    agent_name: body["agentName"].as_str().unwrap_or("Blueberry").to_string(),
                    relative_path: Some(resolved.safe_relative_path),
                    content: Some(new_c),
                    diff_text: Some(diff),
                    added_lines: Some(add),
                    removed_lines: Some(rem),
                    command: None,
                    execution_output: None,
                    base_content_hash: Some(hash_secret_hex(&old)),
                    created_at: now.clone(),
                    executed_at: None,
                };
                created.push(p.clone());
                items.insert(0, p);
            }
            Err(e) => skipped.push(format!("{rel}: {e}")),
        }
    }
    save_proposals(&state, &items);
    let mut resp = response_with_proposals(&state, &items);
    resp["created"] = json!(created);
    resp["skipped"] = json!(skipped);
    Json(resp).into_response()
}

pub async fn approve_action(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    let mut items = load_proposals(&state);
    let Some(pos) = items.iter().position(|p| p.id == id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "草案不存在" }))).into_response();
    };
    if items[pos].status != "pending_approval" {
        return (
            StatusCode::CONFLICT,
            Json(json!({ "error": format!("草案已处于 {} 状态，禁止重复执行（防重放保护）。", items[pos].status) })),
        )
            .into_response();
    }
    let root = state.action_workspace_root();
    let now = Utc::now().to_rfc3339();
    if items[pos].kind == "write_file" {
        let rel = items[pos].relative_path.clone().unwrap_or_default();
        let resolved = match resolve_sandboxed_path(&root, &rel) {
            Ok(r) => r,
            Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
        };
        let current_disk = std::fs::read_to_string(&resolved.absolute_path).unwrap_or_default();
        let current_hash = hash_secret_hex(&current_disk);
        if let Some(expected_hash) = items[pos].base_content_hash.as_deref() {
            if current_hash != expected_hash {
                return (
                    StatusCode::CONFLICT,
                    Json(json!({ "error": "目标文件在草案创建后已被外部修改，已中止覆盖（Hash 校验保护）。" })),
                )
                    .into_response();
            }
        }
        if let Some(parent) = resolved.absolute_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let content = items[pos].content.clone().unwrap_or_default();
        match std::fs::write(&resolved.absolute_path, content.as_bytes()) {
            Ok(_) => {
                items[pos].status = "executed".into();
                items[pos].execution_output = Some(format!("已写入 {}（{} bytes）", resolved.safe_relative_path, content.len()));
            }
            Err(e) => {
                items[pos].status = "failed".into();
                items[pos].execution_output = Some(format!("写入失败：{e}"));
            }
        }
    } else {
        let cmd_str = items[pos].command.clone().unwrap_or_default();
        let (safety, reasons) = assess_command_safety(&cmd_str);
        if safety == "blocked" {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": format!("命令已被安全网关拦截：{}", reasons.join("；")) })),
            )
                .into_response();
        }
        let out = run_sandboxed_command(&root, &cmd_str).await;
        match out {
            Ok(txt) => {
                items[pos].status = "executed".into();
                items[pos].execution_output = Some(txt);
            }
            Err(e) => {
                items[pos].status = "failed".into();
                items[pos].execution_output = Some(e);
            }
        }
    }
    items[pos].executed_at = Some(now);
    let updated = items[pos].clone();
    save_proposals(&state, &items);
    let mut resp = response_with_proposals(&state, &items);
    resp["proposal"] = json!(updated);
    Json(resp).into_response()
}

pub async fn reject_action(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    let mut items = load_proposals(&state);
    let Some(pos) = items.iter().position(|p| p.id == id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "草案不存在" }))).into_response();
    };
    items[pos].status = "rejected".into();
    let updated = items[pos].clone();
    save_proposals(&state, &items);
    let mut resp = response_with_proposals(&state, &items);
    resp["proposal"] = json!(updated);
    Json(resp).into_response()
}

pub async fn delete_action(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Json<Value> {
    let mut items = load_proposals(&state);
    items.retain(|p| p.id != id);
    save_proposals(&state, &items);
    Json(response_with_proposals(&state, &items))
}

async fn run_sandboxed_command(cwd: &std::path::Path, cmd_str: &str) -> Result<String, String> {
    let mut cmd = if cfg!(windows) {
        let mut c = tokio::process::Command::new("cmd");
        c.args(["/C", cmd_str]);
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            c.creation_flags(CREATE_NO_WINDOW);
        }
        c
    } else {
        let mut c = tokio::process::Command::new("sh");
        c.args(["-c", cmd_str]);
        c
    };
    cmd.current_dir(cwd);
    let output = tokio::time::timeout(std::time::Duration::from_secs(15), cmd.output())
        .await
        .map_err(|_| "命令执行超时（15s）".to_string())?
        .map_err(|e| format!("命令启动失败：{e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let combined = format!("{stdout}{stderr}").chars().take(4000).collect::<String>();
    if output.status.success() {
        Ok(combined)
    } else {
        Err(format!("exit {}: {combined}", output.status.code().unwrap_or(-1)))
    }
}
