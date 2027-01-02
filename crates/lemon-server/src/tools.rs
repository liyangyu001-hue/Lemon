use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::Utc;
use lemon_protocol::harness::{
    clamp_max_steps, StartRunRequest, AUTONOMY_L0_SUPERVISED, AUTONOMY_L2_OBSERVE,
};
use lemon_protocol::security::{
    assess_command_safety, compute_unified_line_diff, is_safe_public_feed_url,
    resolve_sandboxed_path, sanitize_agent_id,
};
use lemon_protocol::types::AgentMemoryItem;
use serde_json::{json, Value};

use crate::state::AppState;

const MAX_READ_CHARS: usize = 6_000;
const MAX_SEARCH_CHARS: usize = 5_000;
const MAX_SEARCH_MATCHES: usize = 40;
const MAX_SEARCH_FILE_BYTES: u64 = 512 * 1024;
const MAX_DIR_ENTRIES: usize = 120;
const MAX_CMD_OUTPUT_CHARS: usize = 5_000;
const MAX_FETCH_CHARS: usize = 6_000;
const CMD_TIMEOUT_SECS: u64 = 15;
const FETCH_TIMEOUT_SECS: u64 = 10;

/// Decision returned by the autonomy gate before running a tool.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GateDecision {
    Allow,
    RequireApproval,
    Block,
}

/// Execution context passed to every tool invocation inside a harness run.
#[derive(Debug, Clone)]
pub struct ToolContext {
    pub run_id: String,
    pub agent_id: String,
    pub agent_name: String,
    pub autonomy_level: String,
    pub depth: u8,
}

/// Result returned from executing one tool.
#[derive(Debug, Clone)]
pub struct ToolExecResult {
    pub ok: bool,
    pub output: String,
    pub diff_text: Option<String>,
    pub artifact_path: Option<String>,
    pub kind: &'static str, // "observation" | "delegation" | "error"
    pub duration_ms: u64,
}

impl ToolExecResult {
    fn ok_obs(output: String, start: Instant) -> Self {
        Self {
            ok: true,
            output,
            diff_text: None,
            artifact_path: None,
            kind: "observation",
            duration_ms: start.elapsed().as_millis() as u64,
        }
    }

    fn err_obs(output: String, start: Instant) -> Self {
        Self {
            ok: false,
            output,
            diff_text: None,
            artifact_path: None,
            kind: "error",
            duration_ms: start.elapsed().as_millis() as u64,
        }
    }
}

/// Returns the tool catalog injected into the harness LLM system prompt.
pub fn tool_catalog_prompt() -> &'static str {
    r#"Available Tools (strictly sandboxed inside the workspace directory, relative paths only):
1. `list_dir` — args: {"path"?: "."} — List directory entries and byte sizes inside the sandbox.
2. `read_file` — args: {"path": "rel/file.md", "startLine"?: 1, "endLine"?: 200} — Read UTF-8 text file with line numbers.
3. `search_files` — args: {"query": "text", "glob"?: "*.md"} — Case-insensitive recursive substring search across sandbox files.
4. `write_file` — args: {"path": "rel/file.md", "content": "..."} — Create or overwrite a file in the sandbox (computes unified diff).
5. `edit_file` — args: {"path": "rel/file.md", "target": "exact old text", "replacement": "new text"} — Replace exact text in an existing file.
6. `run_command` — args: {"command": "..."} — Run a safe shell command inside the sandbox (15s timeout, high-risk commands blocked).
7. `web_fetch` — args: {"url": "https://..."} — Fetch a public HTTP/HTTPS page or JSON API (SSRF-guarded, 10s timeout).
8. `search_memory` — args: {"query": "...", "agentId"?: "...", "limit"?: 8} — Search SQLite FTS5 long-term agent memories.
9. `save_memory` — args: {"title": "...", "content": "...", "category"?: "fact|preference|decision|lesson", "pinned"?: false, "tags"?: ["..."]} — Save a durable memory for this agent.
10. `delegate_agent` — args: {"targetAgentId": "...", "targetAgentName": "...", "subGoal": "...", "targetAgentRole"?: "..."} — Delegate a bounded sub-task to another agent (max depth 1)."#
}

pub fn is_mutating_tool(tool_name: &str) -> bool {
    matches!(
        tool_name,
        "write_file" | "edit_file" | "run_command" | "save_memory" | "delegate_agent"
    )
}

pub fn is_known_tool(tool_name: &str) -> bool {
    matches!(
        tool_name,
        "list_dir"
            | "read_file"
            | "search_files"
            | "write_file"
            | "edit_file"
            | "run_command"
            | "web_fetch"
            | "search_memory"
            | "save_memory"
            | "delegate_agent"
    )
}

/// Classifies whether a tool call should auto-run, pause for approval, or be blocked.
pub fn classify_tool_gate(
    autonomy_level: &str,
    tool_name: &str,
    args: &Value,
) -> (GateDecision, String) {
    if !is_known_tool(tool_name) {
        return (
            GateDecision::Block,
            format!("未知工具 `{tool_name}`，已拒绝调用。"),
        );
    }

    if tool_name == "run_command" {
        let cmd = args["command"].as_str().unwrap_or("").trim();
        let (safety, reasons) = assess_command_safety(cmd);
        if safety == "blocked" {
            return (
                GateDecision::Block,
                format!("高危命令已被安全网关拦截：{}", reasons.join("；")),
            );
        }
        return match autonomy_level {
            AUTONOMY_L2_OBSERVE => (
                GateDecision::Block,
                "当前处于 L2 只读观察模式，已跳过命令执行。".to_string(),
            ),
            AUTONOMY_L0_SUPERVISED => (
                GateDecision::RequireApproval,
                if reasons.is_empty() {
                    "L0 监督模式：执行命令前需要人工确认。".to_string()
                } else {
                    format!("L0 监督模式（注意事项：{}）", reasons.join("；"))
                },
            ),
            _ => {
                if safety == "caution" {
                    (
                        GateDecision::RequireApproval,
                        format!("L1 工作区模式：检测到敏感命令（{}），请人工确认。", reasons.join("；")),
                    )
                } else {
                    (GateDecision::Allow, String::new())
                }
            }
        };
    }

    match autonomy_level {
        AUTONOMY_L2_OBSERVE => {
            if is_mutating_tool(tool_name) {
                (
                    GateDecision::Block,
                    format!("当前处于 L2 只读观察模式，已跳过写入/变更工具 `{tool_name}`。"),
                )
            } else {
                (GateDecision::Allow, String::new())
            }
        }
        AUTONOMY_L0_SUPERVISED => {
            if matches!(tool_name, "write_file" | "edit_file" | "delegate_agent") {
                (
                    GateDecision::RequireApproval,
                    format!("L0 监督模式：执行 `{tool_name}` 前需要人工批准。"),
                )
            } else {
                (GateDecision::Allow, String::new())
            }
        }
        _ => (GateDecision::Allow, String::new()),
    }
}

/// Builds a compact preview and optional unified diff for inline approval UI.
pub fn preview_tool_diff(state: &AppState, tool_name: &str, args: &Value) -> (String, Option<String>) {
    let root = state.action_workspace_root();
    match tool_name {
        "write_file" => {
            let rel = args["path"].as_str().unwrap_or("");
            let content = args["content"].as_str().unwrap_or("");
            let preview = format!("path={rel} ({} bytes)", content.len());
            let diff = resolve_sandboxed_path(&root, rel).ok().map(|r| {
                let old = std::fs::read_to_string(&r.absolute_path).unwrap_or_default();
                compute_unified_line_diff(&old, content, &r.safe_relative_path).0
            });
            (preview, diff)
        }
        "edit_file" => {
            let rel = args["path"].as_str().unwrap_or("");
            let target = args["target"].as_str().unwrap_or("");
            let replacement = args["replacement"].as_str().unwrap_or("");
            let preview = format!(
                "path={rel} (replace {} chars -> {} chars)",
                target.chars().count(),
                replacement.chars().count()
            );
            let diff = resolve_sandboxed_path(&root, rel).ok().and_then(|r| {
                let old = std::fs::read_to_string(&r.absolute_path).ok()?;
                if target.is_empty() || !old.contains(target) {
                    return None;
                }
                let updated = old.replacen(target, replacement, 1);
                Some(compute_unified_line_diff(&old, &updated, &r.safe_relative_path).0)
            });
            (preview, diff)
        }
        "run_command" => {
            let cmd = args["command"].as_str().unwrap_or("");
            (truncate_chars(cmd, 400), None)
        }
        "delegate_agent" => {
            let target = args["targetAgentName"]
                .as_str()
                .or_else(|| args["targetAgentId"].as_str())
                .unwrap_or("agent");
            let goal = args["subGoal"].as_str().unwrap_or("");
            (truncate_chars(&format!("delegate -> {target}: {goal}"), 400), None)
        }
        _ => (
            truncate_chars(&serde_json::to_string(args).unwrap_or_default(), 400),
            None,
        ),
    }
}

/// Executes one sandboxed tool call.
pub async fn execute_tool(
    state: &Arc<AppState>,
    ctx: &ToolContext,
    tool_name: &str,
    args: &Value,
) -> ToolExecResult {
    let start = Instant::now();
    match tool_name {
        "list_dir" => tool_list_dir(state, args, start),
        "read_file" => tool_read_file(state, args, start),
        "search_files" => tool_search_files(state, args, start),
        "write_file" => tool_write_file(state, args, start),
        "edit_file" => tool_edit_file(state, args, start),
        "run_command" => tool_run_command(state, args, start).await,
        "web_fetch" => tool_web_fetch(args, start).await,
        "search_memory" => tool_search_memory(state, args, start),
        "save_memory" => tool_save_memory(state, ctx, args, start),
        "delegate_agent" => tool_delegate_agent(state, ctx, args, start).await,
        other => ToolExecResult::err_obs(format!("未知工具：{other}"), start),
    }
}

fn ensure_within_root(root: &Path, target: &Path) -> Result<(), String> {
    if let (Ok(canon_root), Ok(canon_target)) = (root.canonicalize(), target.canonicalize()) {
        if !canon_target.starts_with(&canon_root) {
            return Err("目标路径通过符号链接越出沙箱根目录，已拦截。".to_string());
        }
    }
    Ok(())
}

fn tool_list_dir(state: &AppState, args: &Value, start: Instant) -> ToolExecResult {
    let root = state.action_workspace_root();
    let raw_path = args["path"].as_str().unwrap_or(".").trim();
    let (dir_path, display_rel) = if raw_path.is_empty() || raw_path == "." || raw_path == "./" {
        (root.clone(), ".".to_string())
    } else {
        match resolve_sandboxed_path(&root, raw_path) {
            Ok(r) => (r.absolute_path, r.safe_relative_path),
            Err(e) => return ToolExecResult::err_obs(e, start),
        }
    };

    if let Err(e) = ensure_within_root(&root, &dir_path) {
        return ToolExecResult::err_obs(e, start);
    }
    if !dir_path.is_dir() {
        return ToolExecResult::err_obs(format!("目录不存在：{display_rel}"), start);
    }

    let entries = match std::fs::read_dir(&dir_path) {
        Ok(rd) => rd,
        Err(e) => return ToolExecResult::err_obs(format!("读取目录失败：{e}"), start),
    };

    let mut rows: Vec<(bool, String, u64)> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if is_skipped_name(&name) {
            continue;
        }
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        rows.push((meta.is_dir(), name, meta.len()));
    }
    rows.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase())));

    let total = rows.len();
    let mut lines = vec![format!("Directory `{display_rel}` ({total} entries):")];
    for (is_dir, name, size) in rows.into_iter().take(MAX_DIR_ENTRIES) {
        if is_dir {
            lines.push(format!("[DIR]  {name}/"));
        } else {
            lines.push(format!("[FILE] {name} ({size} bytes)"));
        }
    }
    if total > MAX_DIR_ENTRIES {
        lines.push(format!("... ({} more entries truncated)", total - MAX_DIR_ENTRIES));
    }
    ToolExecResult::ok_obs(lines.join("\n"), start)
}

fn tool_read_file(state: &AppState, args: &Value, start: Instant) -> ToolExecResult {
    let root = state.action_workspace_root();
    let rel = args["path"].as_str().unwrap_or("");
    let resolved = match resolve_sandboxed_path(&root, rel) {
        Ok(r) => r,
        Err(e) => return ToolExecResult::err_obs(e, start),
    };
    if let Err(e) = ensure_within_root(&root, &resolved.absolute_path) {
        return ToolExecResult::err_obs(e, start);
    }
    if !resolved.absolute_path.is_file() {
        return ToolExecResult::err_obs(format!("文件不存在：{}", resolved.safe_relative_path), start);
    }
    let bytes = match std::fs::read(&resolved.absolute_path) {
        Ok(b) => b,
        Err(e) => return ToolExecResult::err_obs(format!("读取文件失败：{e}"), start),
    };
    let text = String::from_utf8_lossy(&bytes);
    let all_lines: Vec<&str> = text.lines().collect();
    let total_lines = all_lines.len();
    let start_line = args["startLine"].as_u64().unwrap_or(1).max(1) as usize;
    let end_line = args["endLine"]
        .as_u64()
        .map(|n| n as usize)
        .unwrap_or(total_lines.max(1))
        .max(start_line);

    if total_lines == 0 {
        return ToolExecResult::ok_obs(format!("File `{}` is empty (0 lines).", resolved.safe_relative_path), start);
    }

    let from = (start_line - 1).min(total_lines);
    let to = end_line.min(total_lines);
    let mut out = format!(
        "File `{}` (lines {}-{} of {}):\n",
        resolved.safe_relative_path,
        from + 1,
        to,
        total_lines
    );
    for (idx, line) in all_lines[from..to].iter().enumerate() {
        let formatted = format!("{:>4} | {line}\n", from + idx + 1);
        if out.chars().count() + formatted.chars().count() > MAX_READ_CHARS {
            out.push_str("... (truncated at 6000 chars)");
            break;
        }
        out.push_str(&formatted);
    }
    ToolExecResult::ok_obs(out, start)
}

fn tool_search_files(state: &AppState, args: &Value, start: Instant) -> ToolExecResult {
    let root = state.action_workspace_root();
    let query = args["query"].as_str().unwrap_or("").trim();
    if query.is_empty() {
        return ToolExecResult::err_obs("search_files 缺少非空 query 参数。".to_string(), start);
    }
    let glob_pat = args["glob"].as_str().map(str::trim).filter(|s| !s.is_empty());
    let needle = query.to_lowercase();

    let mut matches = Vec::new();
    let mut total_chars = 0usize;
    let mut stack = vec![root.clone()];

    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        let mut entries: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        entries.sort();
        for path in entries {
            let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
            if is_skipped_name(name) {
                continue;
            }
            if path.is_dir() {
                stack.push(path);
                continue;
            }
            let Ok(rel_path) = path.strip_prefix(&root) else { continue };
            let rel = rel_path.to_string_lossy().replace('\\', "/");
            if resolve_sandboxed_path(&root, &rel).is_err() {
                continue;
            }
            if let Some(pat) = glob_pat {
                if !simple_glob_match(pat, &rel) && !simple_glob_match(pat, name) {
                    continue;
                }
            }
            let Ok(meta) = path.metadata() else { continue };
            if meta.len() > MAX_SEARCH_FILE_BYTES {
                continue;
            }
            let Ok(bytes) = std::fs::read(&path) else { continue };
            let Ok(content) = std::str::from_utf8(&bytes) else { continue };
            for (idx, line) in content.lines().enumerate() {
                if line.to_lowercase().contains(&needle) {
                    let hit = format!("{rel}:{}: {}", idx + 1, truncate_chars(line.trim(), 200));
                    total_chars += hit.len() + 1;
                    matches.push(hit);
                    if matches.len() >= MAX_SEARCH_MATCHES || total_chars >= MAX_SEARCH_CHARS {
                        break;
                    }
                }
            }
            if matches.len() >= MAX_SEARCH_MATCHES || total_chars >= MAX_SEARCH_CHARS {
                break;
            }
        }
        if matches.len() >= MAX_SEARCH_MATCHES || total_chars >= MAX_SEARCH_CHARS {
            break;
        }
    }

    if matches.is_empty() {
        ToolExecResult::ok_obs(format!("未找到匹配 `{query}` 的内容。"), start)
    } else {
        let mut body = format!("Found {} match(es) for `{query}`:\n{}", matches.len(), matches.join("\n"));
        if matches.len() >= MAX_SEARCH_MATCHES {
            body.push_str("\n... (results capped at 40 matches)");
        }
        ToolExecResult::ok_obs(body, start)
    }
}

fn tool_write_file(state: &AppState, args: &Value, start: Instant) -> ToolExecResult {
    let root = state.action_workspace_root();
    let rel = args["path"].as_str().unwrap_or("");
    let content = args["content"].as_str().unwrap_or("");
    let resolved = match resolve_sandboxed_path(&root, rel) {
        Ok(r) => r,
        Err(e) => return ToolExecResult::err_obs(e, start),
    };
    if let Some(parent) = resolved.absolute_path.parent() {
        if let Err(e) = std::fs::create_dir_all(parent) {
            return ToolExecResult::err_obs(format!("创建目录失败：{e}"), start);
        }
        if let Err(e) = ensure_within_root(&root, parent) {
            return ToolExecResult::err_obs(e, start);
        }
    }
    let old_content = std::fs::read_to_string(&resolved.absolute_path).unwrap_or_default();
    let (diff_text, added, removed) =
        compute_unified_line_diff(&old_content, content, &resolved.safe_relative_path);

    if let Err(e) = std::fs::write(&resolved.absolute_path, content.as_bytes()) {
        return ToolExecResult::err_obs(format!("写入文件失败：{e}"), start);
    }
    ToolExecResult {
        ok: true,
        output: format!(
            "已写入 `{}`（{} bytes，+{added} / -{removed} lines）",
            resolved.safe_relative_path,
            content.len()
        ),
        diff_text: Some(diff_text),
        artifact_path: Some(resolved.safe_relative_path),
        kind: "observation",
        duration_ms: start.elapsed().as_millis() as u64,
    }
}

fn tool_edit_file(state: &AppState, args: &Value, start: Instant) -> ToolExecResult {
    let root = state.action_workspace_root();
    let rel = args["path"].as_str().unwrap_or("");
    let target = args["target"].as_str().unwrap_or("");
    let replacement = args["replacement"].as_str().unwrap_or("");
    if target.is_empty() {
        return ToolExecResult::err_obs("edit_file 的 target 不能为空。".to_string(), start);
    }
    let resolved = match resolve_sandboxed_path(&root, rel) {
        Ok(r) => r,
        Err(e) => return ToolExecResult::err_obs(e, start),
    };
    if let Err(e) = ensure_within_root(&root, &resolved.absolute_path) {
        return ToolExecResult::err_obs(e, start);
    }
    let old_content = match std::fs::read_to_string(&resolved.absolute_path) {
        Ok(c) => c,
        Err(e) => return ToolExecResult::err_obs(format!("读取目标文件失败：{e}"), start),
    };
    let count = old_content.matches(target).count();
    if count == 0 {
        return ToolExecResult::err_obs(
            format!("在 `{}` 中未找到精确匹配的 target 文本。", resolved.safe_relative_path),
            start,
        );
    }
    let updated = old_content.replacen(target, replacement, 1);
    let (diff_text, added, removed) =
        compute_unified_line_diff(&old_content, &updated, &resolved.safe_relative_path);
    if let Err(e) = std::fs::write(&resolved.absolute_path, updated.as_bytes()) {
        return ToolExecResult::err_obs(format!("保存修改失败：{e}"), start);
    }
    let note = if count > 1 {
        format!("（共匹配 {count} 处，已替换第 1 处）")
    } else {
        String::new()
    };
    ToolExecResult {
        ok: true,
        output: format!(
            "已更新 `{}`（+{added} / -{removed} lines）{note}",
            resolved.safe_relative_path
        ),
        diff_text: Some(diff_text),
        artifact_path: Some(resolved.safe_relative_path),
        kind: "observation",
        duration_ms: start.elapsed().as_millis() as u64,
    }
}

async fn tool_run_command(state: &AppState, args: &Value, start: Instant) -> ToolExecResult {
    let cmd_str = args["command"].as_str().unwrap_or("").trim();
    let (safety, reasons) = assess_command_safety(cmd_str);
    if safety == "blocked" {
        return ToolExecResult::err_obs(
            format!("高危命令已被拦截：{}", reasons.join("；")),
            start,
        );
    }
    let cwd = state.action_workspace_root();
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
    cmd.current_dir(&cwd).kill_on_drop(true);

    let output = match tokio::time::timeout(Duration::from_secs(CMD_TIMEOUT_SECS), cmd.output()).await {
        Ok(Ok(o)) => o,
        Ok(Err(e)) => return ToolExecResult::err_obs(format!("命令启动失败：{e}"), start),
        Err(_) => {
            return ToolExecResult::err_obs(
                format!("命令执行超时（{CMD_TIMEOUT_SECS}s）。"),
                start,
            )
        }
    };

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let combined_raw = format!("{stdout}{stderr}");
    let combined = truncate_chars(combined_raw.trim(), MAX_CMD_OUTPUT_CHARS);
    if output.status.success() {
        let text = if combined.is_empty() {
            "(command succeeded with no output)".to_string()
        } else {
            combined
        };
        ToolExecResult::ok_obs(text, start)
    } else {
        ToolExecResult::err_obs(
            format!("exit {}: {combined}", output.status.code().unwrap_or(-1)),
            start,
        )
    }
}

async fn tool_web_fetch(args: &Value, start: Instant) -> ToolExecResult {
    let url = args["url"].as_str().unwrap_or("").trim();
    if !is_safe_public_feed_url(url) {
        return ToolExecResult::err_obs(
            format!("SSRF 安全策略已拦截该 URL：{url}"),
            start,
        );
    }

    let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("too many redirects");
        }
        if !is_safe_public_feed_url(attempt.url().as_str()) {
            return attempt.error("redirect target blocked by SSRF guard");
        }
        attempt.follow()
    });
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(FETCH_TIMEOUT_SECS))
        .redirect(redirect_policy)
        .user_agent("Lemon-Studio/0.3.0")
        .build()
    {
        Ok(c) => c,
        Err(e) => return ToolExecResult::err_obs(format!("构建请求客户端失败：{e}"), start),
    };

    let resp = match client.get(url).send().await {
        Ok(r) => r,
        Err(e) => return ToolExecResult::err_obs(format!("请求失败：{e}"), start),
    };
    let status = resp.status();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let raw = match resp.text().await {
        Ok(t) => t,
        Err(e) => return ToolExecResult::err_obs(format!("读取响应失败：{e}"), start),
    };
    if !status.is_success() {
        return ToolExecResult::err_obs(
            format!("HTTP {status}: {}", truncate_chars(&raw, 600)),
            start,
        );
    }
    let cleaned = if content_type.contains("html") || raw.trim_start().starts_with("<!") || raw.contains("<body") {
        strip_html_to_text(&raw)
    } else {
        raw.trim().to_string()
    };
    ToolExecResult::ok_obs(
        format!("Fetched {url} (HTTP {status}):\n{}", truncate_chars(&cleaned, MAX_FETCH_CHARS)),
        start,
    )
}

fn tool_search_memory(state: &AppState, args: &Value, start: Instant) -> ToolExecResult {
    let query = args["query"].as_str().unwrap_or("").trim();
    let agent_id = args["agentId"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let limit = args["limit"].as_u64().unwrap_or(8).clamp(1, 20) as usize;
    let items = state.db.search_memories_fts(query, agent_id, limit);
    if items.is_empty() {
        return ToolExecResult::ok_obs(format!("未找到与 `{query}` 相关的长期记忆。"), start);
    }
    let lines: Vec<String> = items
        .into_iter()
        .map(|(aid, m)| {
            let pin = if m.pinned { "[置顶] " } else { "" };
            let tags = if m.tags.is_empty() {
                String::new()
            } else {
                format!(" [tags: {}]", m.tags.join(", "))
            };
            format!(
                "- {pin}({aid}/{}) {}: {}{tags}",
                m.category,
                m.title,
                truncate_chars(&m.content.replace('\n', " "), 240)
            )
        })
        .collect();
    ToolExecResult::ok_obs(format!("Found {} memory item(s):\n{}", lines.len(), lines.join("\n")), start)
}

fn tool_save_memory(
    state: &AppState,
    ctx: &ToolContext,
    args: &Value,
    start: Instant,
) -> ToolExecResult {
    let title = args["title"].as_str().unwrap_or("").trim();
    let content = args["content"].as_str().unwrap_or("").trim();
    if title.is_empty() || content.is_empty() {
        return ToolExecResult::err_obs("save_memory 需要非空的 title 和 content。".to_string(), start);
    }
    let category = match args["category"].as_str().unwrap_or("fact").trim() {
        c @ ("preference" | "fact" | "decision" | "lesson") => c.to_string(),
        _ => "fact".to_string(),
    };
    let pinned = args["pinned"].as_bool().unwrap_or(false);
    let tags: Vec<String> = args["tags"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .take(8)
                .map(ToString::to_string)
                .collect()
        })
        .unwrap_or_default();
    let now = Utc::now().to_rfc3339();
    let mem = AgentMemoryItem {
        id: format!("mem_{}", &uuid::Uuid::new_v4().simple().to_string()[..12]),
        title: truncate_chars(title, 120),
        content: truncate_chars(content, 2000),
        category,
        pinned,
        tags,
        created_at: now.clone(),
        updated_at: now,
    };
    let aid = sanitize_agent_id(&ctx.agent_id);
    if let Err(e) = state.db.upsert_memory(&aid, &mem) {
        return ToolExecResult::err_obs(format!("保存记忆失败：{e}"), start);
    }
    ToolExecResult::ok_obs(format!("已保存记忆 `{}`（agentId={aid}，id={}）", mem.title, mem.id), start)
}

async fn tool_delegate_agent(
    state: &Arc<AppState>,
    ctx: &ToolContext,
    args: &Value,
    start: Instant,
) -> ToolExecResult {
    if ctx.depth >= 1 {
        return ToolExecResult::err_obs(
            "禁止递归委派：当前已处于子智能体执行层级（depth >= 1）。".to_string(),
            start,
        );
    }
    let target_id = args["targetAgentId"]
        .as_str()
        .map(sanitize_agent_id)
        .unwrap_or_else(|| "agent_specialist".to_string());
    let target_name = args["targetAgentName"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Specialist")
        .to_string();
    let target_role = args["targetAgentRole"]
        .as_str()
        .map(str::trim)
        .unwrap_or("协作子智能体")
        .to_string();
    let sub_goal = args["subGoal"].as_str().unwrap_or("").trim();
    if sub_goal.is_empty() {
        return ToolExecResult::err_obs("delegate_agent 缺少非空 subGoal。".to_string(), start);
    }
    let child_req = StartRunRequest {
        agent_id: target_id,
        agent_name: target_name.clone(),
        agent_role: target_role,
        goal: sub_goal.to_string(),
        autonomy_level: ctx.autonomy_level.clone(),
        max_steps: Some(clamp_max_steps(args["maxSteps"].as_u64().map(|n| n as u32)).min(6)),
        system_prompt: Some(format!(
            "你接受了来自 {}（runId={}）的委派子任务，请高效完成并返回精炼结论。",
            ctx.agent_name, ctx.run_id
        )),
        trigger: Some(format!("delegated:{}", ctx.run_id)),
        provider_id: None,
        model_id: None,
    };

    match Box::pin(crate::harness::execute_harness_run_sync(
        state.clone(),
        child_req,
        ctx.depth + 1,
    ))
    .await
    {
        Ok(child_run) => {
            let artifacts = if child_run.artifacts.is_empty() {
                String::new()
            } else {
                format!("\nArtifacts: {}", child_run.artifacts.join(", "))
            };
            let ok = child_run.status == "completed";
            let summary = if !child_run.final_summary.is_empty() {
                child_run.final_summary
            } else {
                child_run.error.unwrap_or_else(|| child_run.status.clone())
            };
            ToolExecResult {
                ok,
                output: json!({
                    "childRunId": child_run.id,
                    "agentName": target_name,
                    "status": child_run.status,
                    "summary": format!("{summary}{artifacts}"),
                    "artifacts": child_run.artifacts,
                    "verified": child_run.verified,
                })
                .to_string(),
                diff_text: None,
                artifact_path: None,
                kind: "delegation",
                duration_ms: start.elapsed().as_millis() as u64,
            }
        }
        Err(e) => ToolExecResult::err_obs(format!("委派子智能体失败：{e}"), start),
    }
}

fn is_skipped_name(name: &str) -> bool {
    matches!(
        name,
        ".git" | ".ssh" | "node_modules" | "target" | ".env" | "lemon.db" | "lemon.db-wal" | "lemon.db-shm"
    )
}

fn simple_glob_match(pattern: &str, text: &str) -> bool {
    let pat = pattern.trim().replace('\\', "/").to_ascii_lowercase();
    let txt = text.replace('\\', "/").to_ascii_lowercase();
    let pat = pat.strip_prefix("**/").unwrap_or(&pat);
    wildcard_match(pat.as_bytes(), txt.as_bytes())
}

fn wildcard_match(pat: &[u8], txt: &[u8]) -> bool {
    let (mut p, mut t) = (0usize, 0usize);
    let mut star_idx: Option<usize> = None;
    let mut match_idx = 0usize;
    while t < txt.len() {
        if p < pat.len() && (pat[p] == b'?' || pat[p] == txt[t]) {
            p += 1;
            t += 1;
        } else if p < pat.len() && pat[p] == b'*' {
            star_idx = Some(p);
            match_idx = t;
            p += 1;
        } else if let Some(si) = star_idx {
            p = si + 1;
            match_idx += 1;
            t = match_idx;
        } else {
            return false;
        }
    }
    while p < pat.len() && pat[p] == b'*' {
        p += 1;
    }
    p == pat.len()
}

fn strip_html_to_text(raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    let mut cleaned = String::with_capacity(raw.len());
    let mut i = 0usize;
    let bytes = raw.as_bytes();
    while i < bytes.len() {
        if bytes[i] == b'<' {
            // Skip <script>...</script> and <style>...</style> blocks
            if lower[i..].starts_with("<script") {
                if let Some(end) = lower[i..].find("</script>") {
                    i += end + 9;
                    cleaned.push(' ');
                    continue;
                }
            }
            if lower[i..].starts_with("<style") {
                if let Some(end) = lower[i..].find("</style>") {
                    i += end + 8;
                    cleaned.push(' ');
                    continue;
                }
            }
            if let Some(close) = raw[i..].find('>') {
                i += close + 1;
                cleaned.push(' ');
                continue;
            }
        }
        if let Some(ch) = raw[i..].chars().next() {
            cleaned.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    let decoded = cleaned
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ");
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glob_matcher_works_for_common_patterns() {
        assert!(simple_glob_match("*.md", "notes/plan.md"));
        assert!(simple_glob_match("src/*.rs", "src/main.rs"));
        assert!(simple_glob_match("**/*.json", "a/b/config.json"));
        assert!(!simple_glob_match("*.rs", "notes/plan.md"));
    }

    #[test]
    fn gate_classification_matches_autonomy_levels() {
        assert_eq!(
            classify_tool_gate("l2_observe", "read_file", &json!({"path":"a.md"})).0,
            GateDecision::Allow
        );
        assert_eq!(
            classify_tool_gate("l2_observe", "write_file", &json!({"path":"a.md"})).0,
            GateDecision::Block
        );
        assert_eq!(
            classify_tool_gate("l1_workspace", "write_file", &json!({"path":"a.md"})).0,
            GateDecision::Allow
        );
        assert_eq!(
            classify_tool_gate("l1_workspace", "run_command", &json!({"command":"npm install foo"})).0,
            GateDecision::RequireApproval
        );
        assert_eq!(
            classify_tool_gate("l1_workspace", "run_command", &json!({"command":"rm -rf /"})).0,
            GateDecision::Block
        );
        assert_eq!(
            classify_tool_gate("l0_supervised", "write_file", &json!({"path":"a.md"})).0,
            GateDecision::RequireApproval
        );
        assert_eq!(
            classify_tool_gate("l0_supervised", "delegate_agent", &json!({"subGoal":"x"})).0,
            GateDecision::RequireApproval
        );
        assert_eq!(
            classify_tool_gate("l0_supervised", "search_files", &json!({"query":"hi"})).0,
            GateDecision::Allow
        );
    }

    #[test]
    fn html_stripper_removes_scripts_and_tags() {
        let html = "<html><head><style>body{color:red}</style><script>alert(1)</script></head><body><h1>Hello</h1><p>World &amp; AI</p></body></html>";
        let text = strip_html_to_text(html);
        assert_eq!(text, "Hello World & AI");
    }
}
