use std::convert::Infallible;
use std::sync::Arc;
use std::time::Instant;

use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use lemon_protocol::harness::{
    clamp_max_steps, normalize_autonomy_level, AgentRunRecord, AgentRunStep, HarnessStepDecision,
    PendingApproval, StartRunRequest, AUTONOMY_L0_SUPERVISED, AUTONOMY_L2_OBSERVE,
};
use lemon_protocol::security::{extract_json_object, resolve_sandboxed_path, sanitize_agent_id};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{broadcast, oneshot, watch};
use tokio_stream::wrappers::UnboundedReceiverStream;
use tokio_stream::StreamExt;

use crate::ai::{build_agent_space_context, generate_text_unified};
use crate::state::AppState;
use crate::tools::{classify_tool_gate, execute_tool, preview_tool_diff, tool_catalog_prompt, GateDecision, ToolContext};

const EVENT_CHANNEL_CAPACITY: usize = 128;
const MAX_HISTORY_MESSAGES: usize = 24;

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ListRunsQuery {
    #[serde(default)]
    pub limit: Option<usize>,
    #[serde(default)]
    pub agent_id: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct RejectRunBody {
    #[serde(default)]
    reason: Option<String>,
}

fn is_terminal_status(status: &str) -> bool {
    matches!(status, "completed" | "failed" | "cancelled")
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        let mut out: String = s.chars().take(max_chars).collect();
        out.push_str("...");
        out
    }
}

fn new_run_record(req: &StartRunRequest) -> Result<AgentRunRecord, String> {
    let goal = req.goal.trim();
    if goal.is_empty() {
        return Err("任务目标（goal）不能为空。".to_string());
    }
    let now = Utc::now().to_rfc3339();
    let agent_id = sanitize_agent_id(if req.agent_id.trim().is_empty() {
        "agent_chief"
    } else {
        req.agent_id.trim()
    });
    let agent_name = if req.agent_name.trim().is_empty() {
        "Lemon".to_string()
    } else {
        req.agent_name.trim().to_string()
    };
    let agent_role = if req.agent_role.trim().is_empty() {
        "自主协作智能体".to_string()
    } else {
        req.agent_role.trim().to_string()
    };
    let trigger = req
        .trigger
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("manual")
        .to_string();

    Ok(AgentRunRecord {
        id: format!("run_{}", uuid::Uuid::new_v4().simple()),
        agent_id,
        agent_name,
        agent_role,
        goal: goal.to_string(),
        trigger,
        autonomy_level: normalize_autonomy_level(&req.autonomy_level).to_string(),
        status: "queued".to_string(),
        current_step: 0,
        max_steps: clamp_max_steps(req.max_steps),
        tool_calls_count: 0,
        verified: false,
        critic_score: None,
        critic_note: None,
        final_summary: String::new(),
        artifacts: Vec::new(),
        pending_approval: None,
        used_provider: None,
        used_model: None,
        error: None,
        created_at: now.clone(),
        updated_at: now,
        finished_at: None,
    })
}

async fn emit_event(state: &AppState, run_id: &str, event: &str, data: Value) {
    let tx = {
        let map = state.harness_events.read().await;
        map.get(run_id).cloned()
    };
    if let Some(tx) = tx {
        let _ = tx.send(json!({ "event": event, "data": data }));
    }
}

async fn persist_run(state: &AppState, run: &mut AgentRunRecord) {
    run.updated_at = Utc::now().to_rfc3339();
    let _ = state.db.upsert_agent_run(run);
    emit_event(state, &run.id, "status", json!({ "run": &run })).await;
}

#[allow(clippy::too_many_arguments)]
async fn record_step(
    state: &AppState,
    run_id: &str,
    step_index: u32,
    kind: &str,
    title: impl Into<String>,
    tool_name: Option<String>,
    args_json: Option<String>,
    output: impl Into<String>,
    diff_text: Option<String>,
    ok: bool,
    duration_ms: u64,
) -> AgentRunStep {
    let step = AgentRunStep {
        id: format!("stp_{}", uuid::Uuid::new_v4().simple()),
        run_id: run_id.to_string(),
        step_index,
        kind: kind.to_string(),
        title: title.into(),
        tool_name,
        args_json,
        output: output.into(),
        diff_text,
        ok,
        duration_ms,
        created_at: Utc::now().to_rfc3339(),
    };
    let _ = state.db.append_run_step(&step);
    emit_event(state, run_id, "step", json!(step)).await;
    step
}

async fn register_runtime_channels(
    state: &AppState,
    run_id: &str,
) -> watch::Receiver<bool> {
    let (ev_tx, _) = broadcast::channel(EVENT_CHANNEL_CAPACITY);
    let (cancel_tx, cancel_rx) = watch::channel(false);
    state.harness_events.write().await.insert(run_id.to_string(), ev_tx);
    state.harness_cancels.write().await.insert(run_id.to_string(), cancel_tx);
    cancel_rx
}

async fn cleanup_runtime_channels(state: &AppState, run: &AgentRunRecord) {
    emit_event(state, &run.id, "done", json!({ "run": run })).await;
    state.harness_approvals.write().await.remove(&run.id);
    state.harness_cancels.write().await.remove(&run.id);
    state.harness_events.write().await.remove(&run.id);
}

fn push_unique_artifact(artifacts: &mut Vec<String>, rel_path: &str) {
    let clean = rel_path.trim().replace('\\', "/");
    if !clean.is_empty() && !artifacts.iter().any(|existing| existing == &clean) {
        artifacts.push(clean);
    }
}

fn build_harness_system_prompt(state: &AppState, run: &AgentRunRecord, req: &StartRunRequest) -> String {
    let space_ctx = build_agent_space_context(state, &run.agent_id);
    let autonomy_desc = match run.autonomy_level.as_str() {
        AUTONOMY_L0_SUPERVISED => "L0 Supervised: write_file, edit_file, run_command, and delegate_agent pause for explicit human approval before executing.",
        AUTONOMY_L2_OBSERVE => "L2 Observe (Read-Only): mutating tools (write_file, edit_file, run_command, save_memory, delegate_agent) are blocked. Only inspect and report.",
        _ => "L1 Workspace: workspace reads/writes, memory, web_fetch, safe commands, and delegation run automatically; caution commands pause for approval.",
    };
    let custom_sp = req
        .system_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("你是务实、严谨、注重证据与验证的自主执行智能体。");

    let mut prompt = format!(
        "你是 {name}（{role}），正在 Lemon Autonomous Agent Harness 中执行多步任务。\n{custom_sp}\n\n\
         Autonomy Mode: {autonomy_desc}\n\
         Max Steps: {max_steps}\n\n\
         {tools}\n\n\
         STRICT OUTPUT CONTRACT:\n\
         Every single turn you MUST respond with EXACTLY ONE JSON object (no markdown commentary outside JSON):\n\
         - To call a tool:\n\
           {{\"thought\":\"brief reasoning\",\"action\":\"tool\",\"toolName\":\"list_dir\",\"args\":{{\"path\":\".\"}}}}\n\
         - When the goal is complete (or impossible to continue):\n\
           {{\"thought\":\"final check\",\"action\":\"done\",\"summary\":\"concise Chinese/user-language deliverable summary\",\"artifacts\":[\"relative/path/created.md\"]}}\n\n\
         RULES:\n\
         - Use relative paths only inside the sandbox workspace.\n\
         - Never claim you created/edited a file unless a write_file or edit_file tool call actually succeeded.\n\
         - Prefer inspecting files with list_dir / read_file / search_files before writing.\n\
         - Keep thoughts crisp (1-2 sentences) and final summary clear and actionable.",
        name = run.agent_name,
        role = run.agent_role,
        max_steps = run.max_steps,
        tools = tool_catalog_prompt(),
    );

    if !space_ctx.is_empty() {
        prompt.push_str("\n\n");
        prompt.push_str(&space_ctx);
    }
    prompt
}

fn push_history(history: &mut Vec<(String, String)>, role: &str, content: String) {
    history.push((role.to_string(), truncate_chars(&content, 4000)));
    if history.len() > MAX_HISTORY_MESSAGES {
        let excess = history.len() - MAX_HISTORY_MESSAGES;
        history.drain(0..excess);
    }
}

async fn finish_cancelled(state: &AppState, run: &mut AgentRunRecord, step_index: u32) {
    run.status = "cancelled".to_string();
    run.pending_approval = None;
    run.finished_at = Some(Utc::now().to_rfc3339());
    if run.final_summary.is_empty() {
        run.final_summary = "任务已由用户取消。".to_string();
    }
    record_step(
        state,
        &run.id,
        step_index,
        "final",
        "任务已取消",
        None,
        None,
        &run.final_summary,
        None,
        false,
        0,
    )
    .await;
    persist_run(state, run).await;
    cleanup_runtime_channels(state, run).await;
}

async fn run_verification_pass(
    state: &Arc<AppState>,
    run: &mut AgentRunRecord,
    req: &StartRunRequest,
    step_index: u32,
) {
    let start = Instant::now();
    let root = state.action_workspace_root();
    let mut existing = Vec::new();
    let mut missing = Vec::new();

    for art in &run.artifacts {
        match resolve_sandboxed_path(&root, art) {
            Ok(resolved) if resolved.absolute_path.is_file() => existing.push(resolved.safe_relative_path),
            _ => missing.push(art.clone()),
        }
    }

    let mut verified = missing.is_empty() && !run.final_summary.trim().is_empty();
    let mut score: u32 = if !missing.is_empty() {
        45
    } else if run.tool_calls_count > 0 {
        84
    } else {
        72
    };
    let mut note = if missing.is_empty() {
        if existing.is_empty() {
            "无待校验产物文件，总结非空。".to_string()
        } else {
            format!("已核验 {} 个产物文件均真实存在于沙箱中。", existing.len())
        }
    } else {
        format!("以下声明产物在沙箱中不存在：{}", missing.join("、"))
    };

    if run.tool_calls_count > 0 {
        let critic_sys = "你是严格的结果验收 Critic。只返回一个 JSON 对象：{\"score\":0-100,\"verified\":true|false,\"note\":\"一句话点评\"}。";
        let critic_prompt = format!(
            "任务目标：{}\n工具调用次数：{}\n已存在产物：{:?}\n缺失产物：{:?}\n最终总结：{}\n请客观评分。",
            run.goal,
            run.tool_calls_count,
            existing,
            missing,
            truncate_chars(&run.final_summary, 2000)
        );
        if let Ok((raw, _)) = generate_text_unified(
            state,
            critic_sys,
            &critic_prompt,
            &[],
            req.provider_id.as_deref(),
            req.model_id.as_deref(),
            0.1,
        )
        .await
        {
            if let Some(v) = extract_json_object(&raw) {
                if let Some(s) = v["score"].as_u64() {
                    score = (s as u32).min(100);
                }
                if let Some(ver) = v["verified"].as_bool() {
                    verified = ver && missing.is_empty();
                }
                if let Some(n) = v["note"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
                    note = format!("{n}{}", if missing.is_empty() { "" } else { "（存在缺失产物）" });
                }
            }
        }
    }

    run.artifacts = existing;
    run.verified = verified;
    run.critic_score = Some(score);
    run.critic_note = Some(note.clone());

    let detail = format!(
        "评分：{score}/100 · {}\n{}{}",
        if verified { "通过验收" } else { "待复核" },
        note,
        if missing.is_empty() {
            String::new()
        } else {
            format!("\n缺失产物：{}", missing.join(", "))
        }
    );
    record_step(
        state,
        &run.id,
        step_index,
        "verification",
        format!("验收评估 {score}/100"),
        None,
        None,
        detail,
        None,
        verified,
        start.elapsed().as_millis() as u64,
    )
    .await;
}

async fn execute_harness_loop(
    state: Arc<AppState>,
    mut run: AgentRunRecord,
    req: StartRunRequest,
    depth: u8,
    mut cancel_rx: watch::Receiver<bool>,
) -> AgentRunRecord {
    if let Some(latest) = state.db.get_agent_run(&run.id) {
        if latest.status == "cancelled" {
            run.status = "cancelled".to_string();
            run.finished_at = latest.finished_at.or_else(|| Some(Utc::now().to_rfc3339()));
            cleanup_runtime_channels(&state, &run).await;
            return run;
        }
    }
    run.status = "running".to_string();
    persist_run(&state, &mut run).await;

    let system_prompt = build_harness_system_prompt(&state, &run, &req);
    let mut history: Vec<(String, String)> = Vec::new();
    let mut next_user_prompt = format!(
        "Mission Goal:\n{}\n\nBegin step 1 now. Return exactly one JSON object.",
        run.goal
    );
    let mut consecutive_parse_errors = 0u8;
    let mut completed_by_model = false;
    let mut last_observation = String::new();

    for step_index in 1..=run.max_steps {
        if *cancel_rx.borrow() {
            finish_cancelled(&state, &mut run, step_index).await;
            return run;
        }

        run.current_step = step_index;
        persist_run(&state, &mut run).await;

        let llm_start = Instant::now();
        let llm_res = tokio::select! {
            biased;
            _ = cancel_rx.changed() => {
                if *cancel_rx.borrow() {
                    finish_cancelled(&state, &mut run, step_index).await;
                    return run;
                }
                return run;
            }
            res = generate_text_unified(
                &state,
                &system_prompt,
                &next_user_prompt,
                &history,
                req.provider_id.as_deref(),
                req.model_id.as_deref(),
                0.2,
            ) => res
        };

        let (raw_reply, prov) = match llm_res {
            Ok(pair) => pair,
            Err(e) => {
                run.status = "failed".to_string();
                run.error = Some(e.clone());
                run.pending_approval = None;
                run.finished_at = Some(Utc::now().to_rfc3339());
                record_step(
                    &state,
                    &run.id,
                    step_index,
                    "error",
                    "模型调用失败",
                    None,
                    None,
                    &e,
                    None,
                    false,
                    llm_start.elapsed().as_millis() as u64,
                )
                .await;
                persist_run(&state, &mut run).await;
                cleanup_runtime_channels(&state, &run).await;
                return run;
            }
        };

        run.used_provider = Some(prov.name.clone());
        run.used_model = Some(prov.model.clone());

        let decision = extract_json_object(&raw_reply)
            .ok_or_else(|| "未检测到合法 JSON 对象".to_string())
            .and_then(|v| HarnessStepDecision::from_json(&v));

        let decision = match decision {
            Ok(d) => {
                consecutive_parse_errors = 0;
                d
            }
            Err(parse_err) => {
                consecutive_parse_errors += 1;
                record_step(
                    &state,
                    &run.id,
                    step_index,
                    "error",
                    "步骤 JSON 解析失败",
                    None,
                    None,
                    format!("{parse_err}\nRaw: {}", truncate_chars(&raw_reply, 600)),
                    None,
                    false,
                    llm_start.elapsed().as_millis() as u64,
                )
                .await;
                if consecutive_parse_errors <= 1 {
                    push_history(&mut history, "user", next_user_prompt.clone());
                    push_history(&mut history, "assistant", raw_reply);
                    next_user_prompt = "Format error: you MUST reply with EXACTLY ONE JSON object matching {\"thought\":\"...\",\"action\":\"tool\",\"toolName\":\"...\",\"args\":{...}} OR {\"thought\":\"...\",\"action\":\"done\",\"summary\":\"...\",\"artifacts\":[...]}. Retry now.".to_string();
                    continue;
                }
                // Graceful fallback if model answered in plain prose twice
                let fallback = raw_reply.trim().to_string();
                if !fallback.is_empty() {
                    run.final_summary = truncate_chars(&fallback, 4000);
                    completed_by_model = true;
                    break;
                }
                run.status = "failed".to_string();
                run.error = Some(format!("模型连续两次未返回合法步骤 JSON：{parse_err}"));
                run.finished_at = Some(Utc::now().to_rfc3339());
                persist_run(&state, &mut run).await;
                cleanup_runtime_channels(&state, &run).await;
                return run;
            }
        };

        push_history(&mut history, "user", next_user_prompt.clone());
        push_history(&mut history, "assistant", raw_reply.clone());

        match decision {
            HarnessStepDecision::Done {
                thought,
                summary,
                artifacts,
            } => {
                if !thought.is_empty() {
                    record_step(
                        &state,
                        &run.id,
                        step_index,
                        "thought",
                        format!("步骤 {step_index} 思考"),
                        None,
                        None,
                        thought,
                        None,
                        true,
                        llm_start.elapsed().as_millis() as u64,
                    )
                    .await;
                }
                for art in artifacts {
                    push_unique_artifact(&mut run.artifacts, &art);
                }
                run.final_summary = if summary.trim().is_empty() {
                    if last_observation.is_empty() {
                        "任务已完成。".to_string()
                    } else {
                        truncate_chars(&last_observation, 1200)
                    }
                } else {
                    summary
                };
                completed_by_model = true;
                break;
            }
            HarnessStepDecision::Tool {
                thought,
                tool_name,
                args,
            } => {
                if !thought.is_empty() {
                    record_step(
                        &state,
                        &run.id,
                        step_index,
                        "thought",
                        format!("步骤 {step_index} 思考"),
                        None,
                        None,
                        thought,
                        None,
                        true,
                        llm_start.elapsed().as_millis() as u64,
                    )
                    .await;
                }

                let args_json = serde_json::to_string_pretty(&args).unwrap_or_else(|_| "{}".to_string());
                let (gate, reason) = classify_tool_gate(&run.autonomy_level, &tool_name, &args);

                match gate {
                    GateDecision::Block => {
                        record_step(
                            &state,
                            &run.id,
                            step_index,
                            "approval_gate",
                            format!("已拦截 `{tool_name}`"),
                            Some(tool_name.clone()),
                            Some(args_json),
                            &reason,
                            None,
                            false,
                            0,
                        )
                        .await;
                        last_observation = reason.clone();
                        next_user_prompt = format!(
                            "OBSERVATION (blocked by autonomy/safety policy for `{tool_name}`):\n{reason}\nAdapt your plan and return the next JSON step."
                        );
                        continue;
                    }
                    GateDecision::RequireApproval => {
                        let (args_preview, diff_text) = preview_tool_diff(&state, &tool_name, &args);
                        let (tx, rx) = oneshot::channel::<Result<(), String>>();
                        state
                            .harness_approvals
                            .write()
                            .await
                            .insert(run.id.clone(), tx);

                        run.status = "waiting_approval".to_string();
                        run.pending_approval = Some(PendingApproval {
                            step_index,
                            tool_name: tool_name.clone(),
                            reason: reason.clone(),
                            args_preview,
                            diff_text: diff_text.clone(),
                        });
                        persist_run(&state, &mut run).await;

                        record_step(
                            &state,
                            &run.id,
                            step_index,
                            "approval_gate",
                            format!("等待审批 `{tool_name}`"),
                            Some(tool_name.clone()),
                            Some(args_json.clone()),
                            &reason,
                            diff_text.clone(),
                            true,
                            0,
                        )
                        .await;

                        let approval_outcome = tokio::select! {
                            biased;
                            _ = cancel_rx.changed() => {
                                state.harness_approvals.write().await.remove(&run.id);
                                if *cancel_rx.borrow() {
                                    finish_cancelled(&state, &mut run, step_index).await;
                                    return run;
                                }
                                Err("cancelled".to_string())
                            }
                            res = rx => {
                                match res {
                                    Ok(inner) => inner,
                                    Err(_) => Err("审批通道已关闭".to_string()),
                                }
                            }
                        };

                        state.harness_approvals.write().await.remove(&run.id);
                        run.pending_approval = None;
                        run.status = "running".to_string();
                        persist_run(&state, &mut run).await;

                        if let Err(reject_reason) = approval_outcome {
                            record_step(
                                &state,
                                &run.id,
                                step_index,
                                "approval_gate",
                                format!("已拒绝 `{tool_name}`"),
                                Some(tool_name.clone()),
                                None,
                                &reject_reason,
                                None,
                                false,
                                0,
                            )
                            .await;
                            last_observation = format!("人类拒绝了 `{tool_name}`：{reject_reason}");
                            next_user_prompt = format!(
                                "OBSERVATION (human rejected `{tool_name}`):\n{reject_reason}\nRespect this decision and adapt your plan."
                            );
                            continue;
                        }

                        record_step(
                            &state,
                            &run.id,
                            step_index,
                            "approval_gate",
                            format!("已批准 `{tool_name}`"),
                            Some(tool_name.clone()),
                            None,
                            "人工已批准，继续执行。",
                            None,
                            true,
                            0,
                        )
                        .await;
                    }
                    GateDecision::Allow => {}
                }

                let call_title = format!("调用 `{tool_name}`");
                let (_, preview_diff) = preview_tool_diff(&state, &tool_name, &args);
                record_step(
                    &state,
                    &run.id,
                    step_index,
                    "tool_call",
                    call_title,
                    Some(tool_name.clone()),
                    Some(args_json),
                    String::new(),
                    preview_diff,
                    true,
                    0,
                )
                .await;

                let tool_ctx = ToolContext {
                    run_id: run.id.clone(),
                    agent_id: run.agent_id.clone(),
                    agent_name: run.agent_name.clone(),
                    autonomy_level: run.autonomy_level.clone(),
                    depth,
                };

                let exec_res = tokio::select! {
                    biased;
                    _ = cancel_rx.changed() => {
                        if *cancel_rx.borrow() {
                            finish_cancelled(&state, &mut run, step_index).await;
                            return run;
                        }
                        return run;
                    }
                    res = execute_tool(&state, &tool_ctx, &tool_name, &args) => res
                };

                run.tool_calls_count += 1;
                if let Some(art) = exec_res.artifact_path.as_deref() {
                    push_unique_artifact(&mut run.artifacts, art);
                }
                persist_run(&state, &mut run).await;

                record_step(
                    &state,
                    &run.id,
                    step_index,
                    exec_res.kind,
                    if exec_res.ok {
                        format!("`{tool_name}` 返回结果")
                    } else {
                        format!("`{tool_name}` 执行失败")
                    },
                    Some(tool_name.clone()),
                    None,
                    &exec_res.output,
                    exec_res.diff_text.clone(),
                    exec_res.ok,
                    exec_res.duration_ms,
                )
                .await;

                last_observation = exec_res.output.clone();
                next_user_prompt = format!(
                    "OBSERVATION from `{tool_name}` (ok={}):\n{}\n\nDecide your next step (step {}/{}). Return exactly one JSON object.",
                    exec_res.ok,
                    truncate_chars(&exec_res.output, 3500),
                    step_index + 1,
                    run.max_steps
                );
            }
        }
    }

    if !completed_by_model {
        let wrap_prompt = format!(
            "已达到最大步数（{}）。请直接基于已有工具观察给出简明总结，目标：{}。\n最近观察：{}",
            run.max_steps,
            run.goal,
            truncate_chars(&last_observation, 2000)
        );
        run.final_summary = match generate_text_unified(
            &state,
            "你是务实的任务总结助手，请直接输出简明中文总结。",
            &wrap_prompt,
            &history,
            req.provider_id.as_deref(),
            req.model_id.as_deref(),
            0.2,
        )
        .await
        {
            Ok((text, _)) => text,
            Err(_) => {
                if last_observation.is_empty() {
                    format!("已执行至最大步数（{}），暂无更多输出。", run.max_steps)
                } else {
                    format!("已达到最大步数（{}），最后观察：\n{}", run.max_steps, truncate_chars(&last_observation, 1000))
                }
            }
        };
    }

    let verify_step = run.current_step.max(1);
    run_verification_pass(&state, &mut run, &req, verify_step).await;

    run.status = "completed".to_string();
    run.pending_approval = None;
    run.finished_at = Some(Utc::now().to_rfc3339());
    record_step(
        &state,
        &run.id,
        verify_step,
        "final",
        "任务完成",
        None,
        None,
        &run.final_summary,
        None,
        true,
        0,
    )
    .await;
    persist_run(&state, &mut run).await;
    cleanup_runtime_channels(&state, &run).await;
    run
}

/// Spawns an autonomous harness run in the background and returns its initial queued record.
pub fn spawn_harness_run(
    state: Arc<AppState>,
    req: StartRunRequest,
    depth: u8,
) -> Result<AgentRunRecord, String> {
    let run = new_run_record(&req)?;
    state.db.upsert_agent_run(&run)?;
    let initial = run.clone();
    let run_id = run.id.clone();

    tokio::spawn(async move {
        let cancel_rx = register_runtime_channels(&state, &run_id).await;
        let _ = execute_harness_loop(state, run, req, depth, cancel_rx).await;
    });

    Ok(initial)
}

/// Executes an autonomous harness run inline until completion (used by `agent_run` & `delegate_agent`).
pub async fn execute_harness_run_sync(
    state: Arc<AppState>,
    req: StartRunRequest,
    depth: u8,
) -> Result<AgentRunRecord, String> {
    let run = new_run_record(&req)?;
    state.db.upsert_agent_run(&run)?;
    let cancel_rx = register_runtime_channels(&state, &run.id).await;
    Ok(execute_harness_loop(state, run, req, depth, cancel_rx).await)
}

// --- Axum Handlers ---

/// `POST /api/v1/harness/runs`
pub async fn start_run(
    State(state): State<Arc<AppState>>,
    Json(req): Json<StartRunRequest>,
) -> Response {
    match spawn_harness_run(state, req, 0) {
        Ok(run) => (StatusCode::CREATED, Json(json!({ "run": run }))).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

/// `GET /api/v1/harness/runs`
pub async fn list_runs(
    State(state): State<Arc<AppState>>,
    Query(query): Query<ListRunsQuery>,
) -> Json<Value> {
    let limit = query.limit.unwrap_or(30).clamp(1, 200);
    let runs = state.db.list_agent_runs(limit, query.agent_id.as_deref());
    Json(json!({ "runs": runs }))
}

/// `GET /api/v1/harness/runs/{run_id}`
pub async fn get_run(
    State(state): State<Arc<AppState>>,
    Path(run_id): Path<String>,
) -> Response {
    let Some(run) = state.db.get_agent_run(&run_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "运行记录不存在" })),
        )
            .into_response();
    };
    let steps = state.db.list_run_steps(&run_id);
    Json(json!({ "run": run, "steps": steps })).into_response()
}

/// `GET /api/v1/harness/runs/{run_id}/stream`
pub async fn stream_run(
    State(state): State<Arc<AppState>>,
    Path(run_id): Path<String>,
) -> Response {
    let Some(run) = state.db.get_agent_run(&run_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "运行记录不存在" })),
        )
            .into_response();
    };
    let steps = state.db.list_run_steps(&run_id);
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<Event>();

    let snapshot_payload = json!({ "run": &run, "steps": steps });
    let _ = tx.send(Event::default().event("snapshot").data(snapshot_payload.to_string()));

    if is_terminal_status(&run.status) {
        let _ = tx.send(Event::default().event("done").data(json!({ "run": run }).to_string()));
    } else {
        let sub_rx = {
            let map = state.harness_events.read().await;
            map.get(&run_id).map(broadcast::Sender::subscribe)
        };
        if let Some(mut bcast_rx) = sub_rx {
            let state_clone = state.clone();
            let rid = run_id.clone();
            tokio::spawn(async move {
                loop {
                    match bcast_rx.recv().await {
                        Ok(msg) => {
                            let ev_name = msg["event"].as_str().unwrap_or("message").to_string();
                            let data_str = msg["data"].to_string();
                            let is_done = ev_name == "done";
                            if tx.send(Event::default().event(ev_name).data(data_str)).is_err() || is_done {
                                break;
                            }
                        }
                        Err(broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(broadcast::error::RecvError::Closed) => {
                            if let Some(final_run) = state_clone.db.get_agent_run(&rid) {
                                let _ = tx.send(
                                    Event::default()
                                        .event("done")
                                        .data(json!({ "run": final_run }).to_string()),
                                );
                            }
                            break;
                        }
                    }
                }
            });
        } else if let Some(latest) = state.db.get_agent_run(&run_id) {
            // Brief window right after spawn before register_runtime_channels runs: poll briefly
            let state_clone = state.clone();
            let rid = run_id.clone();
            if is_terminal_status(&latest.status) {
                let _ = tx.send(Event::default().event("done").data(json!({ "run": latest }).to_string()));
            } else {
                tokio::spawn(async move {
                    let mut maybe_rx = None;
                    for _ in 0..20 {
                        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                        let map = state_clone.harness_events.read().await;
                        if let Some(sender) = map.get(&rid) {
                            maybe_rx = Some(sender.subscribe());
                            break;
                        }
                        drop(map);
                        if let Some(r) = state_clone.db.get_agent_run(&rid) {
                            if is_terminal_status(&r.status) {
                                let _ = tx.send(Event::default().event("done").data(json!({ "run": r }).to_string()));
                                return;
                            }
                        }
                    }
                    let Some(mut bcast_rx) = maybe_rx else {
                        if let Some(r) = state_clone.db.get_agent_run(&rid) {
                            let _ = tx.send(Event::default().event("done").data(json!({ "run": r }).to_string()));
                        }
                        return;
                    };
                    loop {
                        match bcast_rx.recv().await {
                            Ok(msg) => {
                                let ev_name = msg["event"].as_str().unwrap_or("message").to_string();
                                let data_str = msg["data"].to_string();
                                let is_done = ev_name == "done";
                                if tx.send(Event::default().event(ev_name).data(data_str)).is_err() || is_done {
                                    break;
                                }
                            }
                            Err(broadcast::error::RecvError::Lagged(_)) => continue,
                            Err(broadcast::error::RecvError::Closed) => {
                                if let Some(final_run) = state_clone.db.get_agent_run(&rid) {
                                    let _ = tx.send(
                                        Event::default()
                                            .event("done")
                                            .data(json!({ "run": final_run }).to_string()),
                                    );
                                }
                                break;
                            }
                        }
                    }
                });
            }
        }
    }

    let stream = UnboundedReceiverStream::new(rx).map(Ok::<_, Infallible>);
    Sse::new(stream)
        .keep_alive(KeepAlive::default())
        .into_response()
}

/// `POST /api/v1/harness/runs/{run_id}/approve`
pub async fn approve_run(
    State(state): State<Arc<AppState>>,
    Path(run_id): Path<String>,
) -> Response {
    let Some(mut run) = state.db.get_agent_run(&run_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "运行记录不存在" })),
        )
            .into_response();
    };
    let sender = state.harness_approvals.write().await.remove(&run_id);
    let Some(tx) = sender else {
        return (
            StatusCode::CONFLICT,
            Json(json!({ "error": "当前运行没有待审批操作" })),
        )
            .into_response();
    };
    run.pending_approval = None;
    run.status = "running".to_string();
    persist_run(&state, &mut run).await;
    let _ = tx.send(Ok(()));
    Json(json!({ "run": run })).into_response()
}

/// `POST /api/v1/harness/runs/{run_id}/reject`
pub async fn reject_run(
    State(state): State<Arc<AppState>>,
    Path(run_id): Path<String>,
    body: Bytes,
) -> Response {
    let Some(mut run) = state.db.get_agent_run(&run_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "运行记录不存在" })),
        )
            .into_response();
    };
    let reason = serde_json::from_slice::<RejectRunBody>(&body)
        .ok()
        .and_then(|b| b.reason)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "用户拒绝执行此操作".to_string());

    let sender = state.harness_approvals.write().await.remove(&run_id);
    let Some(tx) = sender else {
        return (
            StatusCode::CONFLICT,
            Json(json!({ "error": "当前运行没有待审批操作" })),
        )
            .into_response();
    };
    run.pending_approval = None;
    run.status = "running".to_string();
    persist_run(&state, &mut run).await;
    let _ = tx.send(Err(reason));
    Json(json!({ "run": run })).into_response()
}

/// `POST /api/v1/harness/runs/{run_id}/cancel`
pub async fn cancel_run(
    State(state): State<Arc<AppState>>,
    Path(run_id): Path<String>,
) -> Response {
    let Some(mut run) = state.db.get_agent_run(&run_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "运行记录不存在" })),
        )
            .into_response();
    };
    if is_terminal_status(&run.status) {
        return Json(json!({ "run": run })).into_response();
    }
    if let Some(cancel_tx) = state.harness_cancels.read().await.get(&run_id) {
        let _ = cancel_tx.send(true);
    }
    // Wake any pending approval gate immediately
    if let Some(approval_tx) = state.harness_approvals.write().await.remove(&run_id) {
        let _ = approval_tx.send(Err("任务已取消".to_string()));
    }
    run.status = "cancelled".to_string();
    run.pending_approval = None;
    run.finished_at = Some(Utc::now().to_rfc3339());
    persist_run(&state, &mut run).await;
    Json(json!({ "run": run })).into_response()
}
