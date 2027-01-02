use lemon_server::tools::{execute_tool, ToolContext};
use lemon_server::{start_server, ServerConfig};
use serde_json::{json, Value};

fn temp_data_dir(label: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "lemon_harness_test_{label}_{}",
        uuid::Uuid::new_v4().simple()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn test_ctx(depth: u8) -> ToolContext {
    ToolContext {
        run_id: "run_test".into(),
        agent_id: "agent_cto".into(),
        agent_name: "Blueberry".into(),
        autonomy_level: "l1_workspace".into(),
        depth,
    }
}

#[tokio::test]
async fn tools_sandbox_fs_cmd_ssrf_and_fts5_memory() {
    let dir = temp_data_dir("tools");
    let mut srv = start_server(ServerConfig {
        host: "127.0.0.1".into(),
        port: 0,
        data_dir: dir.clone(),
        dist_dir: None,
        enable_mdns: false,
        desktop_bridge_secret: "secret".into(),
    })
    .await
    .unwrap();
    let state = srv.state.clone();
    let ctx = test_ctx(0);

    // 1. write_file + diff + artifact path
    let wr = execute_tool(
        &state,
        &ctx,
        "write_file",
        &json!({ "path": "notes/PLAN.md", "content": "Line 1\nAlpha marker\nLine 3\n" }),
    )
    .await;
    assert!(wr.ok, "write_file failed: {}", wr.output);
    assert_eq!(wr.artifact_path.as_deref(), Some("notes/PLAN.md"));
    assert!(wr.diff_text.as_deref().unwrap_or("").contains("+Alpha marker"));

    // 2. read_file
    let rd = execute_tool(
        &state,
        &ctx,
        "read_file",
        &json!({ "path": "notes/PLAN.md", "startLine": 1, "endLine": 10 }),
    )
    .await;
    assert!(rd.ok, "read_file failed: {}", rd.output);
    assert!(rd.output.contains("Alpha marker"));

    // 3. edit_file
    let ed = execute_tool(
        &state,
        &ctx,
        "edit_file",
        &json!({ "path": "notes/PLAN.md", "target": "Alpha marker", "replacement": "Beta marker" }),
    )
    .await;
    assert!(ed.ok, "edit_file failed: {}", ed.output);
    assert!(ed.diff_text.as_deref().unwrap_or("").contains("-Alpha marker"));
    assert!(ed.diff_text.as_deref().unwrap_or("").contains("+Beta marker"));

    // 4. list_dir
    let ls = execute_tool(&state, &ctx, "list_dir", &json!({ "path": "notes" })).await;
    assert!(ls.ok, "list_dir failed: {}", ls.output);
    assert!(ls.output.contains("PLAN.md"));

    // 5. search_files
    let sf = execute_tool(&state, &ctx, "search_files", &json!({ "query": "beta marker" })).await;
    assert!(sf.ok, "search_files failed: {}", sf.output);
    assert!(sf.output.contains("PLAN.md"));

    // 6. run_command safe
    let cmd_ok = execute_tool(&state, &ctx, "run_command", &json!({ "command": "echo ok" })).await;
    assert!(cmd_ok.ok, "run_command echo ok failed: {}", cmd_ok.output);
    assert!(cmd_ok.output.to_ascii_lowercase().contains("ok"));

    // 7. Path traversal block
    let traversal = execute_tool(
        &state,
        &ctx,
        "write_file",
        &json!({ "path": "../evil.txt", "content": "nope" }),
    )
    .await;
    assert!(!traversal.ok, "traversal should be blocked");

    // 8. Destructive command block
    let bad_cmd = execute_tool(&state, &ctx, "run_command", &json!({ "command": "rm -rf /" })).await;
    assert!(!bad_cmd.ok, "rm -rf / should be blocked");

    // 9. SSRF block
    let ssrf = execute_tool(
        &state,
        &ctx,
        "web_fetch",
        &json!({ "url": "http://127.0.0.1/" }),
    )
    .await;
    assert!(!ssrf.ok, "loopback web_fetch should be blocked");

    // 10. save_memory + search_memory FTS5
    let sm = execute_tool(
        &state,
        &ctx,
        "save_memory",
        &json!({ "title": "Harness Verification", "content": "Lemon v0.3.0 FTS5 memory works cleanly", "category": "fact", "pinned": true }),
    )
    .await;
    assert!(sm.ok, "save_memory failed: {}", sm.output);

    let search = execute_tool(
        &state,
        &ctx,
        "search_memory",
        &json!({ "query": "Harness", "agentId": "agent_cto" }),
    )
    .await;
    assert!(search.ok, "search_memory failed: {}", search.output);
    assert!(search.output.contains("Harness Verification"));

    // 11. Recursion depth guard on delegate_agent
    let deep_ctx = test_ctx(1);
    let del = execute_tool(
        &state,
        &deep_ctx,
        "delegate_agent",
        &json!({ "targetAgentId": "agent_chief", "targetAgentName": "Lemon", "subGoal": "noop" }),
    )
    .await;
    assert!(!del.ok, "depth >= 1 delegation should be rejected");

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn harness_rest_lifecycle_and_graceful_no_key_failure() {
    let dir = temp_data_dir("harness_rest");
    let mut srv = start_server(ServerConfig {
        host: "127.0.0.1".into(),
        port: 0,
        data_dir: dir.clone(),
        dist_dir: None,
        enable_mdns: false,
        desktop_bridge_secret: "secret".into(),
    })
    .await
    .unwrap();
    let base = format!("http://127.0.0.1:{}", srv.port);
    let client = reqwest::Client::new();

    // Ensure no provider key leaks from environment during this isolated test
    let saved_keys: Vec<(&str, Option<String>)> = [
        "DEEPSEEK_API_KEY",
        "GEMINI_API_KEY",
        "OPENAI_API_KEY",
        "OPENROUTER_API_KEY",
        "OLLAMA_BASE_URL",
    ]
    .into_iter()
    .map(|k| {
        let prev = std::env::var(k).ok();
        std::env::remove_var(k);
        (k, prev)
    })
    .collect();

    // Health reports v0.3.0
    let health: Value = client
        .get(format!("{base}/api/v1/health"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(health["version"], "0.3.0");

    // OpenAPI includes new harness & autonomy paths
    let openapi: Value = client
        .get(format!("{base}/api/v1/openapi.json"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(openapi["paths"].get("/api/v1/harness/runs").is_some());
    assert!(openapi["paths"].get("/api/v1/autonomy/orders").is_some());

    // Initial list is empty
    let list0: Value = client
        .get(format!("{base}/api/v1/harness/runs"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(list0["runs"].as_array().unwrap().len(), 0);

    // Start a run without API key -> cleanly records failed run in SQLite rather than crashing
    let start_resp: Value = client
        .post(format!("{base}/api/v1/harness/runs"))
        .json(&json!({
            "agentId": "agent_cto",
            "agentName": "Blueberry",
            "agentRole": "CTO",
            "goal": "List workspace files",
            "autonomyLevel": "l1_workspace",
            "maxSteps": 4
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let run_id = start_resp["run"]["id"].as_str().unwrap().to_string();

    // Wait briefly for async failure record
    let mut final_detail = Value::Null;
    for _ in 0..30 {
        let d: Value = client
            .get(format!("{base}/api/v1/harness/runs/{run_id}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let st = d["run"]["status"].as_str().unwrap_or("");
        if matches!(st, "failed" | "completed" | "cancelled") {
            final_detail = d;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert_eq!(final_detail["run"]["status"], "failed");
    assert!(final_detail["steps"].is_array());
    assert!(!final_detail["run"]["error"].as_str().unwrap_or("").is_empty());

    // Cancel endpoint returns cancelled status cleanly on a freshly seeded running record
    let mut cancel_target = serde_json::from_value::<lemon_protocol::harness::AgentRunRecord>(
        final_detail["run"].clone(),
    )
    .unwrap();
    cancel_target.id = "run_cancel_test".into();
    cancel_target.status = "running".into();
    cancel_target.error = None;
    srv.state.db.upsert_agent_run(&cancel_target).unwrap();

    let cancelled: Value = client
        .post(format!("{base}/api/v1/harness/runs/run_cancel_test/cancel"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(cancelled["run"]["status"], "cancelled");

    // List now contains both persisted runs
    let list1: Value = client
        .get(format!("{base}/api/v1/harness/runs"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(list1["runs"].as_array().unwrap().len(), 2);

    // Restore env vars
    for (k, prev) in saved_keys {
        if let Some(v) = prev {
            std::env::set_var(k, v);
        }
    }

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn autonomy_seeded_orders_crud_status_and_trigger() {
    let dir = temp_data_dir("autonomy");
    let mut srv = start_server(ServerConfig {
        host: "127.0.0.1".into(),
        port: 0,
        data_dir: dir.clone(),
        dist_dir: None,
        enable_mdns: false,
        desktop_bridge_secret: "secret".into(),
    })
    .await
    .unwrap();
    let base = format!("http://127.0.0.1:{}", srv.port);
    let client = reqwest::Client::new();

    // 1. Verify 4 default standing orders are seeded, all disabled by default
    let orders_resp: Value = client
        .get(format!("{base}/api/v1/autonomy/orders"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let orders = orders_resp["orders"].as_array().unwrap();
    assert_eq!(orders.len(), 4);
    for o in orders {
        assert_eq!(o["enabled"], false);
    }

    // 2. Status reflects seeded counts & daily budget cap
    let status: Value = client
        .get(format!("{base}/api/v1/autonomy/status"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(status["enabled"], true);
    assert_eq!(status["totalOrders"], 4);
    assert_eq!(status["enabledOrders"], 0);
    assert_eq!(status["dailyBudgetCap"], 24);

    // 3. Create custom order
    let created: Value = client
        .post(format!("{base}/api/v1/autonomy/orders"))
        .json(&json!({
            "agentId": "agent_cto",
            "agentName": "Blueberry",
            "agentRole": "CTO",
            "title": "Test Health Check",
            "objective": "Inspect workspace files",
            "triggerKind": "interval_minutes",
            "intervalMinutes": 60,
            "autonomyLevel": "l2_observe",
            "enabled": true,
            "preferLocalLlm": false
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let new_id = created["order"]["id"].as_str().unwrap().to_string();
    assert_eq!(created["orders"].as_array().unwrap().len(), 5);
    assert_eq!(created["order"]["enabled"], true);

    // 4. Patch order
    let patched: Value = client
        .patch(format!("{base}/api/v1/autonomy/orders/{new_id}"))
        .json(&json!({ "title": "Updated Health Check", "enabled": false }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(patched["order"]["title"], "Updated Health Check");
    assert_eq!(patched["order"]["enabled"], false);

    // 5. Trigger order manually -> never hangs, returns valid decision & updates run metadata
    let trig: Value = client
        .post(format!("{base}/api/v1/autonomy/orders/order_cto_audit/trigger"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let decision = trig["decision"].as_str().unwrap();
    assert!(decision == "act" || decision == "idle_noop");
    assert!(!trig["reason"].as_str().unwrap_or("").is_empty());
    assert_eq!(trig["order"]["lastDecision"], decision);

    // 6. Delete custom order
    let deleted: Value = client
        .delete(format!("{base}/api/v1/autonomy/orders/{new_id}"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(deleted["ok"], true);
    assert_eq!(deleted["orders"].as_array().unwrap().len(), 4);

    // 7. Re-fetching orders must NOT resurrect deleted custom order or duplicate seeds
    let after: Value = client
        .get(format!("{base}/api/v1/autonomy/orders"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(after["orders"].as_array().unwrap().len(), 4);

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn mock_llm_full_e2e_loop_approval_gates_and_ooda_idle() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    use axum::extract::State as AxumState;
    use axum::routing::post;
    use axum::{Json, Router};

    #[derive(Default)]
    struct MockCounters {
        loop_step: AtomicUsize,
        reject_step: AtomicUsize,
        approve_step: AtomicUsize,
    }

    async fn mock_chat(
        AxumState(counters): AxumState<Arc<MockCounters>>,
        Json(body): Json<Value>,
    ) -> Json<Value> {
        let msgs = body["messages"].as_array().cloned().unwrap_or_default();
        let sys = msgs
            .first()
            .and_then(|m| m["content"].as_str())
            .unwrap_or("");
        let first_user = msgs
            .iter()
            .find(|m| m["role"].as_str() == Some("user"))
            .and_then(|m| m["content"].as_str())
            .unwrap_or("");

        let reply_json: Value = if sys.contains("OODA 巡检调度官") {
            json!({
                "decision": "idle_noop",
                "reason": "All clean"
            })
        } else if sys.contains("Critic") {
            json!({
                "score": 95,
                "verified": true,
                "note": "Verified"
            })
        } else if first_user.contains("LOOP_E2E.md") {
            match counters.loop_step.fetch_add(1, Ordering::SeqCst) {
                0 => json!({
                    "thought": "Inspect workspace first",
                    "action": "tool",
                    "toolName": "list_dir",
                    "args": { "path": "." }
                }),
                1 => json!({
                    "thought": "Write LOOP_E2E.md artifact",
                    "action": "tool",
                    "toolName": "write_file",
                    "args": { "path": "LOOP_E2E.md", "content": "# Loop E2E Verified\nMock multi-step harness passed.\n" }
                }),
                2 => json!({
                    "thought": "Read back LOOP_E2E.md to confirm",
                    "action": "tool",
                    "toolName": "read_file",
                    "args": { "path": "LOOP_E2E.md", "startLine": 1, "endLine": 20 }
                }),
                3 => json!({
                    "thought": "Save verification summary to FTS5 memory",
                    "action": "tool",
                    "toolName": "save_memory",
                    "args": { "title": "Loop E2E Memory", "content": "LOOP_E2E.md verified via deterministic mock LLM", "category": "fact", "pinned": true }
                }),
                _ => json!({
                    "thought": "All checks done",
                    "action": "done",
                    "summary": "Created and verified LOOP_E2E.md and saved FTS5 memory.",
                    "artifacts": ["LOOP_E2E.md"]
                }),
            }
        } else if first_user.contains("GATE_E2E.md") {
            match counters.reject_step.fetch_add(1, Ordering::SeqCst) {
                0 => json!({
                    "thought": "Attempt supervised write to GATE_E2E.md",
                    "action": "tool",
                    "toolName": "write_file",
                    "args": { "path": "GATE_E2E.md", "content": "should not be written" }
                }),
                _ => json!({
                    "thought": "User rejected write; finish cleanly",
                    "action": "done",
                    "summary": "Aborted write to GATE_E2E.md after rejection.",
                    "artifacts": []
                }),
            }
        } else if first_user.contains("GATE_APPROVED.md") {
            match counters.approve_step.fetch_add(1, Ordering::SeqCst) {
                0 => json!({
                    "thought": "Request supervised write to GATE_APPROVED.md",
                    "action": "tool",
                    "toolName": "write_file",
                    "args": { "path": "GATE_APPROVED.md", "content": "approved-by-human" }
                }),
                _ => json!({
                    "thought": "Write approved and completed",
                    "action": "done",
                    "summary": "Created GATE_APPROVED.md after human approval.",
                    "artifacts": ["GATE_APPROVED.md"]
                }),
            }
        } else {
            json!({
                "thought": "Fallback done",
                "action": "done",
                "summary": "Mock completed.",
                "artifacts": []
            })
        };

        Json(json!({
            "id": "chatcmpl-mock",
            "object": "chat.completion",
            "choices": [{
                "index": 0,
                "message": { "role": "assistant", "content": reply_json.to_string() },
                "finish_reason": "stop"
            }]
        }))
    }

    // 1. Bind local deterministic mock OpenAI-compatible server on 127.0.0.1:0
    let counters = Arc::new(MockCounters::default());
    let mock_router = Router::new()
        .route("/v1/chat/completions", post(mock_chat))
        .with_state(counters);
    let mock_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mock_port = mock_listener.local_addr().unwrap().port();
    let (mock_stop_tx, mock_stop_rx) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(mock_listener, mock_router)
            .with_graceful_shutdown(async move {
                let _ = mock_stop_rx.await;
            })
            .await;
    });
    let mock_base = format!("http://127.0.0.1:{mock_port}/v1");

    // 2. Start isolated Lemon server and point AI providers at local mock (DB beats env vars)
    let dir = temp_data_dir("mock_e2e");
    let mut srv = start_server(ServerConfig {
        host: "127.0.0.1".into(),
        port: 0,
        data_dir: dir.clone(),
        dist_dir: None,
        enable_mdns: false,
        desktop_bridge_secret: "secret".into(),
    })
    .await
    .unwrap();
    let mut settings = lemon_protocol::types::RuntimeSettings::default();
    settings.openai_api_key = "mock".into();
    settings.openai_base_url = mock_base.clone();
    settings.deepseek_api_key = "mock".into();
    settings.deepseek_base_url = mock_base;
    srv.state.db.kv_set("settings", &settings).unwrap();

    let base = format!("http://127.0.0.1:{}", srv.port);
    let client = reqwest::Client::new();
    let workbench = srv.state.action_workspace_root();

    // 3. Full l1_workspace multi-step ReAct loop + Critic + disk artifact + FTS5 memory
    let start_loop: Value = client
        .post(format!("{base}/api/v1/harness/runs"))
        .json(&json!({
            "agentId": "agent_cto",
            "agentName": "Blueberry",
            "agentRole": "CTO",
            "goal": "List workspace, write LOOP_E2E.md, read it back, save memory, and finish.",
            "autonomyLevel": "l1_workspace",
            "maxSteps": 8
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let loop_id = start_loop["run"]["id"].as_str().unwrap().to_string();

    let mut loop_run = Value::Null;
    for _ in 0..80 {
        let d: Value = client
            .get(format!("{base}/api/v1/harness/runs/{loop_id}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        if matches!(d["run"]["status"].as_str(), Some("completed" | "failed" | "cancelled")) {
            loop_run = d;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert_eq!(loop_run["run"]["status"], "completed", "loop run: {loop_run}");
    assert!(loop_run["run"]["toolCallsCount"].as_u64().unwrap_or(0) >= 4);
    assert_eq!(loop_run["run"]["verified"], true);
    assert_eq!(loop_run["run"]["criticScore"], 95);
    assert_eq!(loop_run["run"]["criticNote"], "Verified");
    let arts: Vec<&str> = loop_run["run"]["artifacts"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(arts.contains(&"LOOP_E2E.md"), "missing LOOP_E2E.md in artifacts: {arts:?}");

    let loop_file = workbench.join("LOOP_E2E.md");
    assert!(loop_file.is_file(), "LOOP_E2E.md not created on disk");
    let loop_content = std::fs::read_to_string(&loop_file).unwrap();
    assert!(loop_content.contains("Loop E2E Verified"));

    let mem_hits = srv.state.db.search_memories_fts("LOOP_E2E", Some("agent_cto"), 5);
    assert!(!mem_hits.is_empty(), "expected saved FTS5 memory for LOOP_E2E");

    // 4a. l0_supervised gate pauses at waiting_approval -> reject prevents file write
    let start_rej: Value = client
        .post(format!("{base}/api/v1/harness/runs"))
        .json(&json!({
            "agentId": "agent_cto",
            "agentName": "Blueberry",
            "agentRole": "CTO",
            "goal": "Create GATE_E2E.md carefully.",
            "autonomyLevel": "l0_supervised",
            "maxSteps": 4
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let rej_id = start_rej["run"]["id"].as_str().unwrap().to_string();

    let mut paused = false;
    for _ in 0..80 {
        let d: Value = client
            .get(format!("{base}/api/v1/harness/runs/{rej_id}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        if d["run"]["status"] == "waiting_approval" {
            assert_eq!(d["run"]["pendingApproval"]["toolName"], "write_file");
            paused = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert!(paused, "l0_supervised run should pause at waiting_approval");
    assert!(!workbench.join("GATE_E2E.md").exists(), "GATE_E2E.md must not exist before approval");

    let rej_resp = client
        .post(format!("{base}/api/v1/harness/runs/{rej_id}/reject"))
        .json(&json!({ "reason": "denied in E2E test" }))
        .send()
        .await
        .unwrap();
    assert_eq!(rej_resp.status().as_u16(), 200);

    for _ in 0..80 {
        let d: Value = client
            .get(format!("{base}/api/v1/harness/runs/{rej_id}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        if matches!(d["run"]["status"].as_str(), Some("completed" | "failed" | "cancelled")) {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert!(!workbench.join("GATE_E2E.md").exists(), "GATE_E2E.md must NOT be written after reject");

    // 4b. l0_supervised gate pauses at waiting_approval -> approve writes file to disk
    let start_app: Value = client
        .post(format!("{base}/api/v1/harness/runs"))
        .json(&json!({
            "agentId": "agent_cto",
            "agentName": "Blueberry",
            "agentRole": "CTO",
            "goal": "Create GATE_APPROVED.md carefully.",
            "autonomyLevel": "l0_supervised",
            "maxSteps": 4
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let app_id = start_app["run"]["id"].as_str().unwrap().to_string();

    let mut paused_app = false;
    for _ in 0..80 {
        let d: Value = client
            .get(format!("{base}/api/v1/harness/runs/{app_id}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        if d["run"]["status"] == "waiting_approval" {
            paused_app = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert!(paused_app, "second l0_supervised run should pause at waiting_approval");
    assert!(!workbench.join("GATE_APPROVED.md").exists());

    let app_resp = client
        .post(format!("{base}/api/v1/harness/runs/{app_id}/approve"))
        .send()
        .await
        .unwrap();
    assert_eq!(app_resp.status().as_u16(), 200);

    let mut app_final = Value::Null;
    for _ in 0..80 {
        let d: Value = client
            .get(format!("{base}/api/v1/harness/runs/{app_id}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        if matches!(d["run"]["status"].as_str(), Some("completed" | "failed" | "cancelled")) {
            app_final = d;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert_eq!(app_final["run"]["status"], "completed", "approved run: {app_final}");
    let app_file = workbench.join("GATE_APPROVED.md");
    assert!(app_file.is_file(), "GATE_APPROVED.md must exist after approval");
    assert_eq!(std::fs::read_to_string(&app_file).unwrap(), "approved-by-human");

    // 5. OODA Standing Order trigger -> idle_noop persisted cleanly
    let trig: Value = client
        .post(format!("{base}/api/v1/autonomy/orders/order_cto_audit/trigger"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(trig["triggered"], false);
    assert_eq!(trig["decision"], "idle_noop");
    assert_eq!(trig["reason"], "All clean");
    assert_eq!(trig["order"]["lastDecision"], "idle_noop");

    let orders_after: Value = client
        .get(format!("{base}/api/v1/autonomy/orders"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let persisted = orders_after["orders"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["id"] == "order_cto_audit")
        .unwrap();
    assert_eq!(persisted["lastDecision"], "idle_noop");

    let _ = mock_stop_tx.send(());
    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}
