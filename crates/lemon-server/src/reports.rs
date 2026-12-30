use std::sync::Arc;

use axum::extract::{Path, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use lemon_protocol::security::escape_html;
use lemon_protocol::types::BattleReportCard;
use serde_json::{json, Value};

use crate::state::AppState;

pub async fn list_reports(State(state): State<Arc<AppState>>) -> Json<Value> {
    Json(json!({
        "schemaVersion": 1,
        "reports": state.db.list_battle_reports(),
    }))
}

pub async fn save_report(State(state): State<Arc<AppState>>, Json(mut card): Json<BattleReportCard>) -> Response {
    if card.id.trim().is_empty() {
        card.id = format!("rep_{}", uuid::Uuid::new_v4().simple());
    }
    let now = Utc::now().to_rfc3339();
    if card.created_at.is_empty() { card.created_at = now.clone(); }
    card.updated_at = now;
    if let Err(e) = state.db.upsert_battle_report(&card) {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response();
    }
    let share_path = format!("/share/report/{}", card.id);
    Json(json!({
        "report": card,
        "sharePath": share_path,
        "reports": state.db.list_battle_reports(),
    }))
    .into_response()
}

pub async fn update_report(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(patch): Json<Value>,
) -> Response {
    let Some(mut card) = state.db.get_battle_report(&id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "战报不存在" }))).into_response();
    };
    if let Some(p) = patch["pinned"].as_bool() { card.pinned = p; }
    if let Some(t) = patch["topic"].as_str() { card.topic = t.to_string(); }
    if let Some(s) = patch["summary"].as_str() { card.summary = s.to_string(); }
    card.updated_at = Utc::now().to_rfc3339();
    let _ = state.db.upsert_battle_report(&card);
    Json(json!({ "report": card, "reports": state.db.list_battle_reports() })).into_response()
}

pub async fn delete_report(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Json<Value> {
    let ok = state.db.delete_battle_report(&id);
    Json(json!({ "ok": ok, "reports": state.db.list_battle_reports() }))
}

pub async fn share_report_html(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    let Some(card) = state.db.get_battle_report(&id) else {
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .body("<!doctype html><html><body><h1>战报不存在</h1></body></html>".into())
            .unwrap();
    };

    let topic = escape_html(&card.topic);
    let summary = escape_html(&card.summary);
    let created = escape_html(&card.created_at);
    let mode = escape_html(&card.mode);
    let turns_html: String = card
        .turns
        .iter()
        .map(|t| {
            let sender = escape_html(t["senderName"].as_str().unwrap_or("Agent"));
            let role = escape_html(t["senderRole"].as_str().unwrap_or(""));
            let content = escape_html(t["content"].as_str().unwrap_or("")).replace('\n', "<br/>");
            format!("<div class='turn'><h3>{sender} <span>{role}</span></h3><p>{content}</p></div>")
        })
        .collect::<Vec<_>>()
        .join("\n");

    let html = format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>{topic} · Lemon 战报</title>
<style>
body{{font-family:system-ui,-apple-system,sans-serif;max-width:780px;margin:0 auto;padding:24px;background:#fafaf9;color:#1c1917;line-height:1.6}}
.card{{background:#fff;border:1px solid #e7e5e4;border-radius:16px;padding:20px;margin-bottom:16px}}
h1{{font-size:22px;margin:0 0 6px}} .meta{{color:#78716c;font-size:13px}}
.turn{{border-top:1px solid #f5f5f4;padding:12px 0}} .turn h3{{font-size:14px;margin:0 0 4px}} .turn span{{color:#78716c;font-weight:normal}}
</style>
</head>
<body>
<div class="card"><h1>🍋 {topic}</h1><div class="meta">模式：{mode} · 时间：{created}</div><p>{summary}</p></div>
<div class="card"><h2>逐字讨论记录</h2>{turns_html}</div>
</body>
</html>"#
    );

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .body(html.into())
        .unwrap()
}
