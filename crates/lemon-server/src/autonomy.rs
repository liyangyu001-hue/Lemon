use std::sync::Arc;
use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::{Local, NaiveTime, Utc};
use lemon_protocol::harness::{
    normalize_autonomy_level, AgentRunRecord, StandingOrder, StartRunRequest,
    AUTONOMY_L1_WORKSPACE, AUTONOMY_L2_OBSERVE,
};
use lemon_protocol::security::extract_json_object;
use lemon_protocol::ws::{MasterFrame, WorkerFrame};
use serde_json::{json, Value};
use tokio::sync::oneshot;

use crate::ai::{build_agent_space_context, generate_text_unified};
use crate::harness;
use crate::state::AppState;

pub const DAILY_BUDGET_CAP: usize = 24;
const AUTONOMY_ENABLED_KEY: &str = "autonomy_enabled";
const AUTONOMY_SEEDED_KEY: &str = "autonomy_seeded_v1";

pub fn is_autonomy_enabled(state: &AppState) -> bool {
    state.db.kv_get::<bool>(AUTONOMY_ENABLED_KEY).unwrap_or(true)
}

pub fn set_autonomy_enabled(state: &AppState, enabled: bool) {
    let _ = state.db.kv_set(AUTONOMY_ENABLED_KEY, &enabled);
}

fn default_standing_orders() -> Vec<StandingOrder> {
    let now = Utc::now().to_rfc3339();
    vec![
        StandingOrder {
            id: "order_chief_brief".into(),
            agent_id: "agent_chief".into(),
            agent_name: "Lemon".into(),
            agent_role: "个人参谋长".into(),
            title: "每日工作空间巡检与简报".into(),
            objective: "盘点当前工作区文件变动与近期关键记忆，整理一份精炼的今日优先事项简报（仅在存在有效新进展或待办缺口时输出更新）。".into(),
            trigger_kind: "daily_time".into(),
            interval_minutes: 1440,
            daily_time: "09:00".into(),
            autonomy_level: AUTONOMY_L1_WORKSPACE.into(),
            enabled: false,
            prefer_local_llm: true,
            last_run_at: None,
            last_decision: None,
            last_run_id: None,
            run_count: 0,
            created_at: now.clone(),
            updated_at: now.clone(),
        },
        StandingOrder {
            id: "order_cto_audit".into(),
            agent_id: "agent_cto".into(),
            agent_name: "Blueberry".into(),
            agent_role: "系统架构师".into(),
            title: "工作区文件健康与计划文档核查".into(),
            objective: "检查工作区中的计划与技术文档结构是否完整、有无遗漏的验收项或明显过时记录，必要时补充检查报告。".into(),
            trigger_kind: "interval_minutes".into(),
            interval_minutes: 120,
            daily_time: "10:00".into(),
            autonomy_level: AUTONOMY_L1_WORKSPACE.into(),
            enabled: false,
            prefer_local_llm: true,
            last_run_at: None,
            last_decision: None,
            last_run_id: None,
            run_count: 0,
            created_at: now.clone(),
            updated_at: now.clone(),
        },
        StandingOrder {
            id: "order_ops_radar".into(),
            agent_id: "agent_ops".into(),
            agent_name: "Avocado".into(),
            agent_role: "增长与运营".into(),
            title: "市场机会雷达与变现复盘".into(),
            objective: "回顾已有运营记忆与工作区文档，只读梳理当前变现思路、潜在风险与下一轮值得关注的机会方向。".into(),
            trigger_kind: "interval_minutes".into(),
            interval_minutes: 180,
            daily_time: "16:00".into(),
            autonomy_level: AUTONOMY_L2_OBSERVE.into(),
            enabled: false,
            prefer_local_llm: true,
            last_run_at: None,
            last_decision: None,
            last_run_id: None,
            run_count: 0,
            created_at: now.clone(),
            updated_at: now.clone(),
        },
        StandingOrder {
            id: "order_cpo_review".into(),
            agent_id: "agent_cpo".into(),
            agent_name: "Peach".into(),
            agent_role: "产品总监".into(),
            title: "产品文档与任务优先级梳理".into(),
            objective: "只读审阅工作区产品文档与记忆条目，检查需求优先级是否清晰，识别需要用户拍板的阻断项。".into(),
            trigger_kind: "daily_time".into(),
            interval_minutes: 1440,
            daily_time: "14:00".into(),
            autonomy_level: AUTONOMY_L2_OBSERVE.into(),
            enabled: false,
            prefer_local_llm: true,
            last_run_at: None,
            last_decision: None,
            last_run_id: None,
            run_count: 0,
            created_at: now.clone(),
            updated_at: now,
        },
    ]
}

pub fn ensure_default_orders_seeded(state: &AppState) {
    if state.db.kv_get::<bool>(AUTONOMY_SEEDED_KEY).unwrap_or(false) {
        return;
    }
    for order in default_standing_orders() {
        let _ = state.db.upsert_standing_order(&order);
    }
    let _ = state.db.kv_set(AUTONOMY_SEEDED_KEY, &true);
}

fn summarize_workspace(state: &AppState) -> String {
    let root = state.action_workspace_root();
    let mut entries = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&root) {
        for entry in rd.flatten().take(24) {
            let name = entry.file_name().to_string_lossy().to_string();
            let meta = entry.metadata().ok();
            let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
            let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
            if is_dir {
                entries.push(format!("{name}/"));
            } else {
                entries.push(format!("{name} ({size}B)"));
            }
        }
    }
    if entries.is_empty() {
        "(工作区当前为空)".into()
    } else {
        entries.sort();
        entries.join(", ")
    }
}

async fn try_local_lan_llm(state: &AppState, system_prompt: &str, user_prompt: &str) -> Option<String> {
    let cs = state.load_cluster_state();
    let ws_workers = state.live_ws_workers.read().await;
    let mut candidates: Vec<(f32, String, String)> = Vec::new();
    for m in &cs.machines {
        if !ws_workers.contains_key(&m.id) {
            continue;
        }
        if let Some(lm) = m.local_models.first() {
            candidates.push((m.cpu_load_pct, m.id.clone(), lm.id.clone()));
        }
    }
    candidates.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let (_, target_mid, resolved_model) = candidates.into_iter().next()?;

    let req_id = format!("ooda_{}", uuid::Uuid::new_v4().simple());
    let (resp_tx, resp_rx) = oneshot::channel::<WorkerFrame>();
    state.pending_llm_calls.write().await.insert(req_id.clone(), resp_tx);

    let payload = json!({
        "model": resolved_model,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ],
        "temperature": 0.2
    });
    let sent = ws_workers
        .get(&target_mid)
        .map(|w| {
            w.tx.send(MasterFrame::LlmProxyRequest {
                request_id: req_id.clone(),
                model: resolved_model,
                payload,
            })
            .is_ok()
        })
        .unwrap_or(false);
    drop(ws_workers);

    if !sent {
        state.pending_llm_calls.write().await.remove(&req_id);
        return None;
    }

    match tokio::time::timeout(Duration::from_secs(25), resp_rx).await {
        Ok(Ok(WorkerFrame::LlmProxyResponse { ok: true, body, .. })) => {
            let text = body["choices"][0]["message"]["content"]
                .as_str()
                .unwrap_or("")
                .trim()
                .to_string();
            if text.is_empty() {
                None
            } else {
                Some(text)
            }
        }
        _ => {
            state.pending_llm_calls.write().await.remove(&req_id);
            None
        }
    }
}

pub struct OodaOutcome {
    pub triggered: bool,
    pub decision: String,
    pub reason: String,
    pub run: Option<AgentRunRecord>,
    pub order: StandingOrder,
}

fn no_provider_configured(state: &AppState) -> bool {
    crate::ai::resolve_provider_chain(state, None, None).is_empty()
}

pub async fn evaluate_order_ooda(
    state: Arc<AppState>,
    order_id: &str,
    manual: bool,
) -> Result<OodaOutcome, (StatusCode, String)> {
    let mut order = state
        .db
        .get_standing_order(order_id)
        .ok_or_else(|| (StatusCode::NOT_FOUND, format!("Standing order '{order_id}' not found")))?;

    let runs_today = state.db.count_runs_today();
    if runs_today >= DAILY_BUDGET_CAP {
        let reason = format!("今日自主执行配额已达上限（{runs_today}/{DAILY_BUDGET_CAP}），已自动跳过。");
        order.last_decision = Some("idle_noop".into());
        order.updated_at = Utc::now().to_rfc3339();
        let _ = state.db.upsert_standing_order(&order);
        return Ok(OodaOutcome {
            triggered: false,
            decision: "idle_noop".into(),
            reason,
            run: None,
            order,
        });
    }

    let ws_summary = summarize_workspace(&state);
    let mem_ctx = build_agent_space_context(&state, &order.agent_id);
    let last_run = order.last_run_at.as_deref().unwrap_or("从未运行");
    let now_local = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();

    let triage_sys = "你是 Lemon 自主代理的 OODA 巡检调度官。只输出一个合法 JSON 对象，不要包含额外说明：{\"decision\":\"act\"|\"idle_noop\",\"reason\":\"简短原因\",\"refinedGoal\":\"如需执行，给出聚焦可执行的任务目标\"}";
    let triage_user = format!(
        "当前时间：{now_local}\n代理：{}（{}）\n常驻职责：{}\n职责目标：{}\n上次执行：{last_run}\n累计执行：{} 次\n触发方式：{}\n工作区文件：{ws_summary}\n相关记忆与技能：{}\n\n请判断是否值得现在启动一次自主执行（act），还是暂无需打扰（idle_noop）。",
        order.agent_name,
        order.agent_role,
        order.title,
        order.objective,
        order.run_count,
        if manual { "用户手动立即巡检" } else { "定时后台巡检" },
        if mem_ctx.is_empty() { "(暂无专属记忆)" } else { &mem_ctx }
    );

    let raw_reply = if order.prefer_local_llm {
        match try_local_lan_llm(&state, triage_sys, &triage_user).await {
            Some(text) => Ok(text),
            None => generate_text_unified(&state, triage_sys, &triage_user, &[], None, None, 0.2)
                .await
                .map(|(t, _)| t),
        }
    } else {
        generate_text_unified(&state, triage_sys, &triage_user, &[], None, None, 0.2)
            .await
            .map(|(t, _)| t)
    };

    let (decision, reason, refined_goal) = match raw_reply {
        Ok(text) => {
            if let Some(v) = extract_json_object(&text) {
                let d = match v["decision"].as_str().unwrap_or("act") {
                    "idle_noop" => "idle_noop".to_string(),
                    _ => "act".to_string(),
                };
                let r = v["reason"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("已完成 OODA 环境研判")
                    .to_string();
                let g = v["refinedGoal"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(&order.objective)
                    .to_string();
                (d, r, g)
            } else {
                ("act".to_string(), "OODA 返回非 JSON，默认执行职责目标。".to_string(), order.objective.clone())
            }
        }
        Err(err) => {
            if manual && no_provider_configured(&state) {
                (
                    "act".to_string(),
                    "未配置 AI 模型密钥，已转交执行器记录明确错误状态。".to_string(),
                    order.objective.clone(),
                )
            } else if manual {
                (
                    "act".to_string(),
                    format!("OODA 预判通道异常（{err}），已按手动触发执行目标。"),
                    order.objective.clone(),
                )
            } else {
                (
                    "idle_noop".to_string(),
                    format!("跳过后台巡检：模型通道暂不可用（{err}）"),
                    order.objective.clone(),
                )
            }
        }
    };

    let now_rfc = Utc::now().to_rfc3339();
    if decision == "idle_noop" {
        order.last_decision = Some("idle_noop".into());
        order.updated_at = now_rfc;
        let _ = state.db.upsert_standing_order(&order);
        return Ok(OodaOutcome {
            triggered: false,
            decision,
            reason,
            run: None,
            order,
        });
    }

    let req = StartRunRequest {
        agent_id: order.agent_id.clone(),
        agent_name: order.agent_name.clone(),
        agent_role: order.agent_role.clone(),
        goal: refined_goal,
        autonomy_level: order.autonomy_level.clone(),
        max_steps: Some(8),
        system_prompt: None,
        trigger: Some(if manual { "manual_order".into() } else { "standing_order".into() }),
        provider_id: None,
        model_id: None,
    };

    match harness::spawn_harness_run(state.clone(), req, 0) {
        Ok(run) => {
            order.run_count = order.run_count.saturating_add(1);
            order.last_run_at = Some(now_rfc.clone());
            order.last_decision = Some("act".into());
            order.last_run_id = Some(run.id.clone());
            order.updated_at = now_rfc;
            let _ = state.db.upsert_standing_order(&order);
            Ok(OodaOutcome {
                triggered: true,
                decision: "act".into(),
                reason,
                run: Some(run),
                order,
            })
        }
        Err(e) => {
            order.last_decision = Some("idle_noop".into());
            order.updated_at = now_rfc;
            let _ = state.db.upsert_standing_order(&order);
            Err((StatusCode::INTERNAL_SERVER_ERROR, format!("Failed to spawn harness run: {e}")))
        }
    }
}

fn is_order_due(order: &StandingOrder) -> bool {
    if !order.enabled {
        return false;
    }
    let now_utc = Utc::now();
    match order.trigger_kind.as_str() {
        "daily_time" => {
            let Ok(target) = NaiveTime::parse_from_str(order.daily_time.trim(), "%H:%M") else {
                return false;
            };
            let now_local = Local::now();
            let now_time = now_local.time();
            let diff_secs = now_time.signed_duration_since(target).num_seconds();
            if !(0..=300).contains(&diff_secs) {
                return false;
            }
            if let Some(last) = &order.last_run_at {
                if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(last) {
                    if dt.with_timezone(&Local).date_naive() == now_local.date_naive() {
                        return false;
                    }
                }
            }
            true
        }
        _ => {
            let mins = order.interval_minutes.max(1) as i64;
            let Some(last) = &order.last_run_at else {
                return true;
            };
            let Ok(dt) = chrono::DateTime::parse_from_rfc3339(last) else {
                return true;
            };
            now_utc.signed_duration_since(dt.with_timezone(&Utc)).num_minutes() >= mins
        }
    }
}

pub fn spawn_autonomy_daemon(state: Arc<AppState>) {
    ensure_default_orders_seeded(&state);
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(60));
        // Skip immediate tick so boot stays instant and calm
        interval.tick().await;
        loop {
            interval.tick().await;
            if !is_autonomy_enabled(&state) {
                continue;
            }
            if state.db.count_runs_today() >= DAILY_BUDGET_CAP {
                continue;
            }
            let orders = state.db.list_standing_orders();
            for order in orders {
                if !is_order_due(&order) {
                    continue;
                }
                if state.db.count_runs_today() >= DAILY_BUDGET_CAP {
                    break;
                }
                let _ = evaluate_order_ooda(state.clone(), &order.id, false).await;
            }
        }
    });
}

// --- Axum Handlers ---

pub async fn get_autonomy_status(State(state): State<Arc<AppState>>) -> Json<Value> {
    ensure_default_orders_seeded(&state);
    let orders = state.db.list_standing_orders();
    let total_orders = orders.len();
    let enabled_orders = orders.iter().filter(|o| o.enabled).count();
    let runs_today = state.db.count_runs_today();
    let active_runs = state
        .db
        .list_agent_runs(50, None)
        .into_iter()
        .filter(|r| matches!(r.status.as_str(), "queued" | "running" | "waiting_approval"))
        .count();

    Json(json!({
        "enabled": is_autonomy_enabled(&state),
        "activeRuns": active_runs,
        "runsToday": runs_today,
        "dailyBudgetCap": DAILY_BUDGET_CAP,
        "totalOrders": total_orders,
        "enabledOrders": enabled_orders,
    }))
}

pub async fn list_orders(State(state): State<Arc<AppState>>) -> Json<Value> {
    ensure_default_orders_seeded(&state);
    Json(json!({ "orders": state.db.list_standing_orders() }))
}

fn parse_autonomy_level(raw: Option<&str>) -> String {
    normalize_autonomy_level(raw.unwrap_or(AUTONOMY_L1_WORKSPACE)).to_string()
}

pub async fn create_order(
    State(state): State<Arc<AppState>>,
    Json(body): Json<Value>,
) -> Response {
    ensure_default_orders_seeded(&state);
    let title = body["title"].as_str().unwrap_or("").trim().to_string();
    let objective = body["objective"].as_str().unwrap_or("").trim().to_string();
    if title.is_empty() || objective.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "title and objective are required" })),
        )
            .into_response();
    }
    let now = Utc::now().to_rfc3339();
    let id = body["id"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| format!("order_{}", &uuid::Uuid::new_v4().simple().to_string()[..10]));

    let trigger_kind = match body["triggerKind"].as_str().unwrap_or("interval_minutes") {
        "daily_time" => "daily_time".to_string(),
        _ => "interval_minutes".to_string(),
    };
    let interval_minutes = body["intervalMinutes"].as_u64().unwrap_or(120).clamp(5, 10080) as u32;
    let daily_time = body["dailyTime"].as_str().unwrap_or("09:00").trim().to_string();

    let order = StandingOrder {
        id,
        agent_id: body["agentId"].as_str().unwrap_or("agent_chief").trim().to_string(),
        agent_name: body["agentName"].as_str().unwrap_or("Lemon").trim().to_string(),
        agent_role: body["agentRole"].as_str().unwrap_or("个人参谋长").trim().to_string(),
        title,
        objective,
        trigger_kind,
        interval_minutes,
        daily_time,
        autonomy_level: parse_autonomy_level(body["autonomyLevel"].as_str()),
        enabled: body["enabled"].as_bool().unwrap_or(false),
        prefer_local_llm: body["preferLocalLlm"].as_bool().unwrap_or(true),
        last_run_at: None,
        last_decision: None,
        last_run_id: None,
        run_count: 0,
        created_at: now.clone(),
        updated_at: now,
    };

    if let Err(e) = state.db.upsert_standing_order(&order) {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response();
    }
    Json(json!({ "order": order, "orders": state.db.list_standing_orders() })).into_response()
}

pub async fn update_order(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    ensure_default_orders_seeded(&state);
    let Some(mut order) = state.db.get_standing_order(&id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "Standing order not found" }))).into_response();
    };
    if let Some(v) = body["agentId"].as_str().filter(|s| !s.trim().is_empty()) {
        order.agent_id = v.trim().to_string();
    }
    if let Some(v) = body["agentName"].as_str().filter(|s| !s.trim().is_empty()) {
        order.agent_name = v.trim().to_string();
    }
    if let Some(v) = body["agentRole"].as_str() {
        order.agent_role = v.trim().to_string();
    }
    if let Some(v) = body["title"].as_str().filter(|s| !s.trim().is_empty()) {
        order.title = v.trim().to_string();
    }
    if let Some(v) = body["objective"].as_str().filter(|s| !s.trim().is_empty()) {
        order.objective = v.trim().to_string();
    }
    if let Some(v) = body["triggerKind"].as_str() {
        if matches!(v, "interval_minutes" | "daily_time") {
            order.trigger_kind = v.to_string();
        }
    }
    if let Some(v) = body["intervalMinutes"].as_u64() {
        order.interval_minutes = v.clamp(5, 10080) as u32;
    }
    if let Some(v) = body["dailyTime"].as_str().filter(|s| !s.trim().is_empty()) {
        order.daily_time = v.trim().to_string();
    }
    if let Some(v) = body["autonomyLevel"].as_str() {
        order.autonomy_level = parse_autonomy_level(Some(v));
    }
    if let Some(v) = body["enabled"].as_bool() {
        order.enabled = v;
    }
    if let Some(v) = body["preferLocalLlm"].as_bool() {
        order.prefer_local_llm = v;
    }
    order.updated_at = Utc::now().to_rfc3339();
    if let Err(e) = state.db.upsert_standing_order(&order) {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response();
    }
    Json(json!({ "order": order, "orders": state.db.list_standing_orders() })).into_response()
}

pub async fn delete_order(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Response {
    ensure_default_orders_seeded(&state);
    if !state.db.delete_standing_order(&id) {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "Standing order not found" }))).into_response();
    }
    Json(json!({ "ok": true, "orders": state.db.list_standing_orders() })).into_response()
}

pub async fn trigger_order(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Response {
    ensure_default_orders_seeded(&state);
    match evaluate_order_ooda(state, &id, true).await {
        Ok(outcome) => Json(json!({
            "triggered": outcome.triggered,
            "decision": outcome.decision,
            "reason": outcome.reason,
            "run": outcome.run,
            "order": outcome.order,
        }))
        .into_response(),
        Err((status, msg)) => (status, Json(json!({ "error": msg }))).into_response(),
    }
}
