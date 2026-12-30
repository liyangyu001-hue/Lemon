use std::sync::Arc;
use std::time::Instant;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use lemon_protocol::security::is_safe_public_feed_url;
use serde_json::{json, Value};

use crate::state::AppState;

fn detect_channel(url: &str) -> &'static str {
    let lower = url.to_lowercase();
    if lower.contains("open.feishu.cn") || lower.contains("open.larksuite.com") {
        "feishu"
    } else if lower.contains("oapi.dingtalk.com") {
        "dingtalk"
    } else if lower.contains("qyapi.weixin.qq.com") {
        "wecom"
    } else if lower.contains("api.telegram.org") {
        "telegram"
    } else {
        "generic"
    }
}

fn build_webhook_payload(url: &str, title: &str, body: &str) -> (&'static str, Value) {
    let ch = detect_channel(url);
    let payload = match ch {
        "feishu" => json!({ "msg_type": "text", "content": { "text": format!("{title}\n\n{body}") } }),
        "dingtalk" => json!({ "msgtype": "markdown", "markdown": { "title": title, "text": format!("### {title}\n\n{body}") } }),
        "wecom" => json!({ "msgtype": "markdown", "markdown": { "content": format!("### {title}\n{body}") } }),
        "telegram" => json!({ "text": format!("*{title}*\n\n{body}"), "parse_mode": "Markdown" }),
        _ => json!({ "source": "Lemon AI Studio", "title": title, "content": body, "timestamp": Utc::now().to_rfc3339() }),
    };
    (ch, payload)
}

pub async fn gateway_ping(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let url = body["endpointUrl"].as_str().unwrap_or("").trim();
    if !is_safe_public_feed_url(url) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "status": 0, "latencyMs": 0, "message": "URL 被安全策略拦截（需公网 HTTP/HTTPS）" }))).into_response();
    }
    let start = Instant::now();
    match state.http_client.get(url).send().await {
        Ok(resp) => Json(json!({
            "ok": resp.status().is_success(),
            "status": resp.status().as_u16(),
            "latencyMs": start.elapsed().as_millis() as u64,
            "message": format!("HTTP {}", resp.status()),
        })).into_response(),
        Err(e) => Json(json!({
            "ok": false, "status": 0, "latencyMs": start.elapsed().as_millis() as u64, "message": e.to_string(),
        })).into_response(),
    }
}

pub async fn gateway_dispatch(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let url = body["endpointUrl"].as_str().unwrap_or("").trim();
    if !is_safe_public_feed_url(url) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "status": 0, "latencyMs": 0, "preview": "URL 被 SSRF 防护拦截" }))).into_response();
    }
    let start = Instant::now();
    match state.http_client.post(url).json(&body).send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            let ok = resp.status().is_success();
            let preview: String = resp.text().await.unwrap_or_default().chars().take(320).collect();
            Json(json!({ "ok": ok, "status": status, "latencyMs": start.elapsed().as_millis() as u64, "preview": preview })).into_response()
        }
        Err(e) => Json(json!({ "ok": false, "status": 0, "latencyMs": start.elapsed().as_millis() as u64, "preview": e.to_string() })).into_response(),
    }
}

async fn send_push_inner(state: &AppState, body: &Value, default_title: &str, default_body: &str) -> Response {
    let url = body["webhookUrl"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| state.pick_setting(|s| &s.push_webhook_url, "PUSH_WEBHOOK_URL", ""));
    let dry_run = body["dryRun"].as_bool().unwrap_or(url.is_empty());
    let (ch, payload) = build_webhook_payload(&url, default_title, default_body);
    if dry_run {
        return Json(json!({ "ok": true, "channel": ch, "dryRun": true, "payload": payload })).into_response();
    }
    if !is_safe_public_feed_url(&url) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": "Webhook URL 被 SSRF 防护拦截" }))).into_response();
    }
    match state.http_client.post(&url).json(&payload).send().await {
        Ok(resp) => Json(json!({
            "ok": resp.status().is_success(),
            "channel": ch,
            "dryRun": false,
            "status": resp.status().as_u16(),
            "payload": payload,
        })).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "ok": false, "channel": ch, "dryRun": false, "error": e.to_string() }))).into_response(),
    }
}

pub async fn push_test(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    send_push_inner(&state, &body, "Lemon v0.2 推送连通测试", "Rust + Tauri v2 控制面在线，Webhook 通道已就绪。").await
}

pub async fn push_daily_brief(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let cluster = state.load_cluster_state();
    let reports = state.db.list_battle_reports().len();
    let brief = format!(
        "在线集群节点：{}\n历史战报数量：{reports}\n时间：{}",
        cluster.machines.iter().filter(|m| m.status != "offline").count(),
        Utc::now().to_rfc3339()
    );
    send_push_inner(&state, &body, "Lemon 每日工作简报", &brief).await
}
