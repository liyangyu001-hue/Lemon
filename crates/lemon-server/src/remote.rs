use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::extract::{ConnectInfo, Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use lemon_protocol::security::{extract_json_object, validate_gui_action};
use lemon_protocol::types::RemotePolicyConfig;
use lemon_protocol::ws::{GuiAction, MasterFrame, WorkerFrame};
use serde_json::{json, Value};
use tokio::sync::oneshot;

use crate::ai::resolve_provider_chain;
use crate::state::AppState;

// --- Policy (Opt-In Controls, All Default OFF) ---

pub async fn get_remote_policy(State(state): State<Arc<AppState>>) -> Json<Value> {
    Json(json!(state.load_remote_policy()))
}

pub async fn save_remote_policy(
    State(state): State<Arc<AppState>>,
    Json(patch): Json<Value>,
) -> Json<Value> {
    let mut policy: RemotePolicyConfig = state.load_remote_policy();
    if let Some(v) = patch["lanTokenPoolOpen"].as_bool() {
        policy.lan_token_pool_open = v;
    }
    if let Some(v) = patch["hostScreenEnabled"].as_bool() {
        policy.host_screen_enabled = v;
    }
    if let Some(v) = patch["hostGuiControlEnabled"].as_bool() {
        policy.host_gui_control_enabled = v;
    }
    if let Some(m) = patch["guiMode"].as_str() {
        if matches!(m, "observe" | "step_approval" | "auto_loop") {
            policy.gui_mode = m.to_string();
        }
    }
    if let Some(steps) = patch["guiMaxSteps"].as_u64() {
        policy.gui_max_steps = steps.clamp(1, 20) as u32;
    }
    let _ = state.save_remote_policy(&policy);

    // Push UpdateLocalPolicy live to connected workers (ONLY the local Host worker honors it)
    let workers = state.live_ws_workers.read().await;
    for w in workers.values() {
        let _ = w.tx.send(MasterFrame::UpdateLocalPolicy {
            screen_enabled: policy.host_screen_enabled,
            gui_control_enabled: policy.host_gui_control_enabled,
        });
    }
    Json(json!(policy))
}

// --- LAN Local LLM Token Broadcast Pool ---

pub async fn get_llm_pool(State(state): State<Arc<AppState>>) -> Json<Value> {
    let policy = state.load_remote_policy();
    let cs = state.load_cluster_state();
    let ws_workers = state.live_ws_workers.read().await;
    let mut nodes = Vec::new();
    let mut models = Vec::new();

    for m in &cs.machines {
        if !ws_workers.contains_key(&m.id) {
            continue;
        }
        nodes.push(json!({
            "machineId": m.id,
            "name": m.name,
            "gpuName": m.gpu_name,
            "cpuLoadPct": m.cpu_load_pct,
            "ramLoadPct": m.ram_load_pct,
            "modelCount": m.local_models.len(),
        }));
        for lm in &m.local_models {
            models.push(json!({
                "id": lm.id,
                "provider": lm.provider,
                "sizeMb": lm.size_mb,
                "machineId": m.id,
                "machineName": m.name,
                "gpuName": m.gpu_name,
                "cpuLoadPct": m.cpu_load_pct,
            }));
        }
    }

    let primary = state.network_info().primary_url;
    Json(json!({
        "broadcastActive": state.mdns_enabled() && !models.is_empty(),
        "lanOpen": policy.lan_token_pool_open,
        "gatewayUrl": format!("{primary}/api/v1/llm"),
        "openaiBaseUrl": format!("{primary}/v1"),
        "modelCount": models.len(),
        "nodeCount": nodes.len(),
        "models": models,
        "nodes": nodes,
    }))
}

pub async fn list_openai_models(State(state): State<Arc<AppState>>) -> Json<Value> {
    let cs = state.load_cluster_state();
    let ws_workers = state.live_ws_workers.read().await;
    let mut seen = std::collections::HashSet::new();
    let mut data = Vec::new();
    let created = Utc::now().timestamp();

    for m in &cs.machines {
        if !ws_workers.contains_key(&m.id) {
            continue;
        }
        for lm in &m.local_models {
            if seen.insert(lm.id.clone()) {
                data.push(json!({
                    "id": lm.id,
                    "object": "model",
                    "created": created,
                    "owned_by": format!("lemon-lan:{}", m.name),
                }));
            }
        }
    }
    Json(json!({ "object": "list", "data": data }))
}

fn check_llm_gateway_auth(state: &AppState, addr: &SocketAddr, headers: &HeaderMap) -> bool {
    if addr.ip().is_loopback() {
        return true;
    }
    if state.load_remote_policy().lan_token_pool_open {
        return true;
    }
    if let Some(v) = headers.get("x-lemon-token").and_then(|v| v.to_str().ok()) {
        if state.verify_legacy_token(v) {
            return true;
        }
    }
    if let Some(v) = headers.get("authorization").and_then(|v| v.to_str().ok()) {
        if let Some(rest) = v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")) {
            if state.verify_legacy_token(rest) {
                return true;
            }
        }
    }
    false
}

pub async fn openai_chat_completions(
    State(state): State<Arc<AppState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if !check_llm_gateway_auth(&state, &addr, &headers) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": { "message": "LAN Token Pool requires X-Lemon-Token or enabling open LAN sharing", "type": "auth_error" } })),
        )
            .into_response();
    }

    let requested = body["model"].as_str().unwrap_or("auto").trim().to_string();
    let cs = state.load_cluster_state();
    let ws_workers = state.live_ws_workers.read().await;

    // Pick least-loaded online WS worker hosting requested model (or first local model when auto/local-fast)
    let mut candidates: Vec<(f32, String, String)> = Vec::new();
    for m in &cs.machines {
        if !ws_workers.contains_key(&m.id) {
            continue;
        }
        if requested == "auto" || requested == "local-fast" || requested.is_empty() {
            if let Some(lm) = m.local_models.first() {
                candidates.push((m.cpu_load_pct, m.id.clone(), lm.id.clone()));
            }
        } else if m.local_models.iter().any(|lm| lm.id == requested) {
            candidates.push((m.cpu_load_pct, m.id.clone(), requested.clone()));
        }
    }
    candidates.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));

    let Some((_, target_mid, resolved_model)) = candidates.into_iter().next() else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "error": { "message": format!("No online LAN worker provides local model '{requested}'"), "type": "model_not_found" } })),
        )
            .into_response();
    };

    let req_id = format!("llm_{}", uuid::Uuid::new_v4().simple());
    let (resp_tx, resp_rx) = oneshot::channel::<WorkerFrame>();
    state.pending_llm_calls.write().await.insert(req_id.clone(), resp_tx);

    let sent = ws_workers
        .get(&target_mid)
        .map(|w| {
            w.tx.send(MasterFrame::LlmProxyRequest {
                request_id: req_id.clone(),
                model: resolved_model,
                payload: body,
            })
            .is_ok()
        })
        .unwrap_or(false);
    drop(ws_workers);

    if !sent {
        state.pending_llm_calls.write().await.remove(&req_id);
        return (StatusCode::BAD_GATEWAY, Json(json!({ "error": { "message": "Worker disconnected" } }))).into_response();
    }

    match tokio::time::timeout(Duration::from_secs(60), resp_rx).await {
        Ok(Ok(WorkerFrame::LlmProxyResponse { ok, status, body, error, .. })) => {
            if ok {
                (StatusCode::from_u16(status).unwrap_or(StatusCode::OK), Json(body)).into_response()
            } else {
                (
                    StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY),
                    Json(json!({ "error": { "message": error.unwrap_or_else(|| "Worker LLM proxy failed".into()) } })),
                )
                    .into_response()
            }
        }
        _ => {
            state.pending_llm_calls.write().await.remove(&req_id);
            (StatusCode::GATEWAY_TIMEOUT, Json(json!({ "error": { "message": "LAN LLM proxy timed out" } }))).into_response()
        }
    }
}

// --- Remote Screen Capture & Opt-In GUI Operator ---

async fn request_screenshot_internal(
    state: &AppState,
    machine_id: &str,
    max_width: u32,
    quality: u8,
) -> Result<(String, String, u32, u32), (StatusCode, String)> {
    let cs = state.load_cluster_state();
    let Some(m) = cs.machines.iter().find(|m| m.id == machine_id) else {
        return Err((StatusCode::NOT_FOUND, "Node not found".into()));
    };
    if !m.screen_enabled {
        return Err((
            StatusCode::FORBIDDEN,
            "该节点未开启远程屏幕监控（默认关闭，请在开关中启用或为 worker 传入 --allow-screen）。".into(),
        ));
    }

    let req_id = format!("scr_{}", uuid::Uuid::new_v4().simple());
    let (tx, rx) = oneshot::channel::<WorkerFrame>();
    state.pending_screen_calls.write().await.insert(req_id.clone(), tx);

    let sent = {
        let ws = state.live_ws_workers.read().await;
        ws.get(machine_id)
            .map(|w| {
                w.tx.send(MasterFrame::ScreenCaptureRequest {
                    request_id: req_id.clone(),
                    max_width,
                    quality,
                })
                .is_ok()
            })
            .unwrap_or(false)
    };
    if !sent {
        state.pending_screen_calls.write().await.remove(&req_id);
        return Err((StatusCode::CONFLICT, "Target worker is not connected over WebSocket".into()));
    }

    match tokio::time::timeout(Duration::from_secs(10), rx).await {
        Ok(Ok(WorkerFrame::ScreenCaptureResponse { ok, mime, data_b64, width, height, error, .. })) => {
            if ok {
                Ok((mime, data_b64, width, height))
            } else {
                Err((StatusCode::FORBIDDEN, error.unwrap_or_else(|| "Capture failed".into())))
            }
        }
        _ => {
            state.pending_screen_calls.write().await.remove(&req_id);
            Err((StatusCode::GATEWAY_TIMEOUT, "Screenshot capture timed out".into()))
        }
    }
}

pub async fn capture_remote_screenshot(
    State(state): State<Arc<AppState>>,
    Path(machine_id): Path<String>,
    body: Option<Json<Value>>,
) -> Response {
    let payload = body.map(|b| b.0).unwrap_or_else(|| json!({}));
    let max_w = payload["maxWidth"].as_u64().unwrap_or(960).clamp(320, 1920) as u32;
    let q = payload["quality"].as_u64().unwrap_or(68).clamp(30, 95) as u8;
    match request_screenshot_internal(&state, &machine_id, max_w, q).await {
        Ok((mime, data_b64, width, height)) => Json(json!({
            "ok": true,
            "mime": mime,
            "dataB64": data_b64,
            "width": width,
            "height": height,
        }))
        .into_response(),
        Err((status, msg)) => (status, Json(json!({ "ok": false, "error": msg }))).into_response(),
    }
}

pub async fn execute_remote_gui_action(
    State(state): State<Arc<AppState>>,
    Path(machine_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let action: GuiAction = match serde_json::from_value(body["action"].clone()) {
        Ok(a) => a,
        Err(e) => {
            return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": format!("Invalid GuiAction: {e}") }))).into_response();
        }
    };
    if let Err(e) = validate_gui_action(&action) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": e }))).into_response();
    }
    let dry_run = body["dryRun"].as_bool().unwrap_or(false);

    let cs = state.load_cluster_state();
    let Some(m) = cs.machines.iter().find(|m| m.id == machine_id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "error": "Node not found" }))).into_response();
    };
    if !dry_run && !m.gui_control_enabled {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "error": "该节点未开启视觉屏幕操作权限（默认关闭，请在开关中启用或为 worker 传入 --allow-gui）。" })),
        )
            .into_response();
    }

    let req_id = format!("gui_{}", uuid::Uuid::new_v4().simple());
    let (tx, rx) = oneshot::channel::<WorkerFrame>();
    state.pending_gui_calls.write().await.insert(req_id.clone(), tx);

    let sent = {
        let ws = state.live_ws_workers.read().await;
        ws.get(&machine_id)
            .map(|w| {
                w.tx.send(MasterFrame::GuiActionExecute {
                    request_id: req_id.clone(),
                    action,
                    dry_run,
                })
                .is_ok()
            })
            .unwrap_or(false)
    };
    if !sent {
        state.pending_gui_calls.write().await.remove(&req_id);
        return (StatusCode::CONFLICT, Json(json!({ "ok": false, "error": "Worker offline" }))).into_response();
    }

    match tokio::time::timeout(Duration::from_secs(15), rx).await {
        Ok(Ok(WorkerFrame::GuiActionResult { ok, message, after_screenshot_b64, width, height, .. })) => {
            Json(json!({
                "ok": ok,
                "message": message,
                "afterScreenshotB64": after_screenshot_b64,
                "width": width,
                "height": height,
            }))
            .into_response()
        }
        _ => {
            state.pending_gui_calls.write().await.remove(&req_id);
            (StatusCode::GATEWAY_TIMEOUT, Json(json!({ "ok": false, "error": "GUI action timed out" }))).into_response()
        }
    }
}

pub async fn plan_remote_gui_step(
    State(state): State<Arc<AppState>>,
    Path(machine_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let goal = body["goal"].as_str().unwrap_or("").trim();
    if goal.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Goal cannot be empty" }))).into_response();
    }
    let screenshot_b64 = match body["screenshotB64"].as_str().filter(|s| !s.is_empty()) {
        Some(s) => s.to_string(),
        None => match request_screenshot_internal(&state, &machine_id, 960, 68).await {
            Ok((_, b64, _, _)) => b64,
            Err((status, msg)) => return (status, Json(json!({ "error": msg }))).into_response(),
        },
    };

    // Find a vision-capable provider (Gemini / OpenAI / OpenRouter)
    let chain = resolve_provider_chain(&state, None, None);
    let vision_prov = chain
        .into_iter()
        .find(|p| matches!(p.id.as_str(), "gemini" | "openai" | "openrouter"));

    let Some(prov) = vision_prov else {
        return (
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({
                "error": "AI 自动识屏规划需要支持视觉多模态的模型（Gemini / OpenAI GPT-4o / OpenRouter）；当前仅配置了纯文本模型。你仍可继续使用实时屏幕监控与手动点击操作。",
                "code": "NO_VISION_PROVIDER"
            })),
        )
            .into_response();
    };

    let sys_prompt = "You are a safe desktop GUI operator. Given a screenshot and a user goal, output ONLY a JSON object with keys: observation (string), thought (string), riskLevel ('safe'|'caution'), and action (one of: {\"kind\":\"click\",\"x\":0..1000,\"y\":0..1000,\"button\":\"left\",\"double\":false}, {\"kind\":\"type_text\",\"text\":\"...\"}, {\"kind\":\"key_press\",\"keys\":[\"ctrl\",\"s\"]}, {\"kind\":\"scroll\",\"dx\":0,\"dy\":-3}, {\"kind\":\"wait\",\"ms\":500}, {\"kind\":\"done\",\"summary\":\"...\"}). Coordinates are normalized 0..=1000.";
    let user_text = format!("Goal: {goal}\nHistory: {}", body["history"]);

    let raw_text = if prov.kind == "gemini" {
        let url = format!("{}/models/{}:generateContent?key={}", prov.base_url, prov.model, prov.api_key);
        let payload = json!({
            "systemInstruction": { "parts": [{ "text": sys_prompt }] },
            "contents": [{
                "role": "user",
                "parts": [
                    { "text": user_text },
                    { "inlineData": { "mimeType": "image/jpeg", "data": screenshot_b64 } }
                ]
            }],
            "generationConfig": { "temperature": 0.2 }
        });
        match state.http_client.post(&url).json(&payload).send().await {
            Ok(resp) if resp.status().is_success() => {
                let v: Value = resp.json().await.unwrap_or_default();
                v["candidates"][0]["content"]["parts"][0]["text"].as_str().unwrap_or("").to_string()
            }
            Ok(resp) => return (StatusCode::BAD_GATEWAY, Json(json!({ "error": format!("Vision API HTTP {}", resp.status()) }))).into_response(),
            Err(e) => return (StatusCode::BAD_GATEWAY, Json(json!({ "error": e.to_string() }))).into_response(),
        }
    } else {
        let url = format!("{}/chat/completions", prov.base_url);
        let payload = json!({
            "model": prov.model,
            "messages": [
                { "role": "system", "content": sys_prompt },
                {
                    "role": "user",
                    "content": [
                        { "type": "text", "text": user_text },
                        { "type": "image_url", "image_url": { "url": format!("data:image/jpeg;base64,{screenshot_b64}") } }
                    ]
                }
            ],
            "temperature": 0.2
        });
        match state.http_client.post(&url).bearer_auth(&prov.api_key).json(&payload).send().await {
            Ok(resp) if resp.status().is_success() => {
                let v: Value = resp.json().await.unwrap_or_default();
                v["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string()
            }
            Ok(resp) => return (StatusCode::BAD_GATEWAY, Json(json!({ "error": format!("Vision API HTTP {}", resp.status()) }))).into_response(),
            Err(e) => return (StatusCode::BAD_GATEWAY, Json(json!({ "error": e.to_string() }))).into_response(),
        }
    };

    let Some(parsed) = extract_json_object(&raw_text) else {
        return (StatusCode::BAD_GATEWAY, Json(json!({ "error": "Vision model did not return valid JSON action", "raw": raw_text }))).into_response();
    };
    Json(json!({
        "observation": parsed["observation"],
        "thought": parsed["thought"],
        "riskLevel": parsed["riskLevel"].as_str().unwrap_or("caution"),
        "action": parsed["action"],
        "screenshotB64": screenshot_b64,
        "provider": prov.name,
        "model": prov.model,
    }))
    .into_response()
}
