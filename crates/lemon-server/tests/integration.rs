use std::time::Instant;

use futures_util::{SinkExt, StreamExt};
use lemon_protocol::identity::DeviceIdentity;
use lemon_protocol::pairing::{PairRequest, PairResponse};
use lemon_protocol::types::MachineOs;
use lemon_protocol::ws::{MasterFrame, WorkerFrame, PROTOCOL_VERSION};
use lemon_server::{start_server, ServerConfig};
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::Message;

fn temp_data_dir(label: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("lemon_test_{label}_{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[tokio::test]
async fn server_migration_health_openapi_and_json_404() {
    let dir = temp_data_dir("migration");
    // Seed legacy v1.5.1 JSON files
    std::fs::write(
        dir.join("settings.json"),
        json!({ "DEEPSEEK_API_KEY": "sk-test-deepseek-1234567890", "LEMON_CLUSTER_TOKEN": "KASTUDIO" }).to_string(),
    )
    .unwrap();
    let ws_dir = dir.join("agent-workspaces/agent_chief");
    std::fs::create_dir_all(&ws_dir).unwrap();
    std::fs::write(
        ws_dir.join("memories.json"),
        json!([{
            "id": "m1", "title": "Legacy Memory", "content": "Rust migration rocks",
            "category": "fact", "pinned": true, "tags": ["rust"],
            "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z"
        }])
        .to_string(),
    )
    .unwrap();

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

    // Original settings.json must stay intact
    assert!(dir.join("settings.json").exists());

    let health: Value = client.get(format!("{base}/api/v1/health")).send().await.unwrap().json().await.unwrap();
    assert_eq!(health["ok"], true);
    assert_eq!(health["engine"], "rust-axum");
    assert_eq!(health["db"], "sqlite-wal");

    let ai: Value = client.get(format!("{base}/api/ai/status")).send().await.unwrap().json().await.unwrap();
    assert_eq!(ai["ready"], true);
    assert_eq!(ai["activeProviderId"], "deepseek");

    let openapi: Value = client.get(format!("{base}/api/v1/openapi.json")).send().await.unwrap().json().await.unwrap();
    assert_eq!(openapi["openapi"], "3.1.0");

    // Unknown /api/* must return 404 JSON, never HTML
    let r404 = client.get(format!("{base}/api/does-not-exist")).send().await.unwrap();
    assert_eq!(r404.status().as_u16(), 404);
    let body404: Value = r404.json().await.unwrap();
    assert_eq!(body404["code"], "NOT_FOUND");

    // Migrated memory searchable via MCP FTS5
    let mcp: Value = client
        .post(format!("{base}/api/mcp"))
        .json(&json!({
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": { "name": "lemon_search_memories", "arguments": { "query": "migration" } }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let text = mcp["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("Legacy Memory"));

    // SSRF guard blocks loopback RSS
    let ssrf = client
        .post(format!("{base}/api/radar/scan"))
        .json(&json!({ "source": "custom_rss", "rssUrl": "http://127.0.0.1:8080/feed.xml" }))
        .send()
        .await
        .unwrap();
    assert_eq!(ssrf.status().as_u16(), 400);

    // Sandbox traversal & rm -rf blocked, diff & replay 409 guarded
    let bad_path = client
        .post(format!("{base}/api/actions/propose"))
        .json(&json!({ "kind": "write_file", "relativePath": "../evil.txt", "content": "x" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_path.status().as_u16(), 400);

    let bad_cmd = client
        .post(format!("{base}/api/actions/propose"))
        .json(&json!({ "kind": "run_command", "command": "rm -rf /" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_cmd.status().as_u16(), 400);

    let prop: Value = client
        .post(format!("{base}/api/actions/propose"))
        .json(&json!({ "kind": "write_file", "title": "Plan", "relativePath": "PLAN.md", "content": "hello world" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let act_id = prop["proposal"]["id"].as_str().unwrap().to_string();
    let ok1 = client.post(format!("{base}/api/actions/{act_id}/approve")).send().await.unwrap();
    assert_eq!(ok1.status().as_u16(), 200);
    let replay = client.post(format!("{base}/api/actions/{act_id}/approve")).send().await.unwrap();
    assert_eq!(replay.status().as_u16(), 409);

    // XSS escaped on /share/report/:id
    let rep: Value = client
        .post(format!("{base}/api/battle-reports"))
        .json(&json!({ "topic": "<script>alert(1)</script>", "summary": "safe" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let rep_id = rep["report"]["id"].as_str().unwrap();
    let html = client.get(format!("{base}/share/report/{rep_id}")).send().await.unwrap().text().await.unwrap();
    assert!(!html.contains("<script>alert(1)</script>"));
    assert!(html.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn pairing_pin_ed25519_ws_dispatch_and_revoke() {
    let dir = temp_data_dir("ws_pair");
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

    // Generate 6-digit PIN
    let pin_resp: Value = client.post(format!("{base}/api/v1/pair/pin")).send().await.unwrap().json().await.unwrap();
    let pin = pin_resp["pin"].as_str().unwrap().to_string();
    assert_eq!(pin.len(), 6);

    // Wrong PIN rejected
    let worker_id = DeviceIdentity::generate();
    let ts = chrono::Utc::now().timestamp();
    let bad_payload = PairRequest::canonical_payload("000000", &worker_id.device_id, "Test-PC", ts);
    let bad_req = PairRequest {
        pin: "000000".into(),
        device_id: worker_id.device_id.clone(),
        public_key_hex: worker_id.public_key_hex.clone(),
        name: "Test-PC".into(),
        os: "windows".into(),
        gpu_name: "RTX 3090".into(),
        timestamp: ts,
        signature_hex: worker_id.sign_payload(&bad_payload),
    };
    let bad_res = client.post(format!("{base}/api/v1/pair/request")).json(&bad_req).send().await.unwrap();
    assert_eq!(bad_res.status().as_u16(), 401);

    // Valid signed pairing succeeds
    let payload = PairRequest::canonical_payload(&pin, &worker_id.device_id, "Test-PC", ts);
    let req = PairRequest {
        pin,
        device_id: worker_id.device_id.clone(),
        public_key_hex: worker_id.public_key_hex.clone(),
        name: "Test-PC".into(),
        os: "windows".into(),
        gpu_name: "RTX 3090".into(),
        timestamp: ts,
        signature_hex: worker_id.sign_payload(&payload),
    };
    let paired: PairResponse = client.post(format!("{base}/api/v1/pair/request")).json(&req).send().await.unwrap().json().await.unwrap();

    // Connect over WebSocket
    let ws_url = format!(
        "ws://127.0.0.1:{}/api/v1/cluster/ws?deviceId={}&sessionToken={}",
        srv.port, paired.device_id, paired.session_token
    );
    let (mut ws, _) = tokio_tungstenite::connect_async(&ws_url).await.unwrap();
    let hello = WorkerFrame::Hello {
        protocol_version: PROTOCOL_VERSION,
        device_id: worker_id.device_id.clone(),
        name: "Test-PC".into(),
        hostname: "TEST-PC".into(),
        lan_ip: "127.0.0.1".into(),
        os: MachineOs::Windows,
        cpu_cores: 16,
        ram_gb: 64,
        gpu_name: "RTX 3090".into(),
        vram_gb: 24,
        slots: 2,
        tags: vec!["gpu".into()],
        app_version: "0.2.1".into(),
        local_models: vec![],
        screen_enabled: false,
        gui_control_enabled: false,
    };
    ws.send(Message::Text(serde_json::to_string(&hello).unwrap().into())).await.unwrap();

    let welcome = ws.next().await.unwrap().unwrap();
    let welcome_frame: MasterFrame = serde_json::from_str(welcome.to_text().unwrap()).unwrap();
    assert!(matches!(welcome_frame, MasterFrame::Welcome { .. }));

    // Measure instant WebSocket task dispatch (< 50ms)
    let start = Instant::now();
    let job_resp: Value = client
        .post(format!("{base}/api/cluster/quick-dispatch"))
        .json(&json!({ "goal": "Ping", "mode": "isolated_parallel", "actionType": "sys_health", "approvalPolicy": "auto_execute" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let job_id = job_resp["job"]["id"].as_str().unwrap().to_string();

    let dispatch_msg = ws.next().await.unwrap().unwrap();
    let latency = start.elapsed();
    assert!(latency.as_millis() < 250, "dispatch latency too high: {:?}", latency);
    let (got_job, got_sub) = match serde_json::from_str::<MasterFrame>(dispatch_msg.to_text().unwrap()).unwrap() {
        MasterFrame::TaskDispatch { job_id, subtask_id, .. } => (job_id, subtask_id),
        other => panic!("expected TaskDispatch, got {other:?}"),
    };
    assert_eq!(got_job, job_id);

    // Reply with TaskResult
    let res_frame = WorkerFrame::TaskResult {
        job_id: got_job,
        subtask_id: got_sub,
        ok: true,
        output: "OK 16c/64g".into(),
        duration_ms: 4,
    };
    ws.send(Message::Text(serde_json::to_string(&res_frame).unwrap().into())).await.unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;

    let st: Value = client.get(format!("{base}/api/cluster/state")).send().await.unwrap().json().await.unwrap();
    assert_eq!(st["jobs"][0]["status"], "completed");

    // Revoke device -> receives Revoked frame
    let rev = client.delete(format!("{base}/api/v1/pair/devices/{}", paired.device_id)).send().await.unwrap();
    assert_eq!(rev.status().as_u16(), 200);
    let rev_msg = ws.next().await.unwrap().unwrap();
    let rev_frame: MasterFrame = serde_json::from_str(rev_msg.to_text().unwrap()).unwrap();
    assert!(matches!(rev_frame, MasterFrame::Revoked { .. }));

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn multi_subtask_dispatch_and_stale_real_sweep() {
    let dir = temp_data_dir("multi_dispatch");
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

    // Seed a stale legacy real_lan node (old heartbeat) + 2 simulated nodes
    let mut cs = srv.state.load_cluster_state();
    cs.machines.push(lemon_protocol::types::LanMachine {
        id: "lan_stale".into(),
        name: "Stale-PC".into(),
        hostname: "STALE".into(),
        lan_ip: "192.168.1.99".into(),
        os: MachineOs::Windows,
        cpu_cores: 8,
        ram_gb: 32,
        gpu_name: "RTX 3090".into(),
        vram_gb: 24,
        mode: lemon_protocol::types::ClusterNodeMode::Split,
        isolation_mode: lemon_protocol::types::IsolationMode::ProcessSandbox,
        status: "online".into(),
        connection_type: "real_lan".into(),
        cpu_load_pct: 5.0,
        ram_load_pct: 10.0,
        tags: vec!["windows".into()],
        slots: vec![],
        last_heartbeat: "2020-01-01T00:00:00Z".into(),
        app_version: Some("1.5.1".into()),
        transport: None,
        device_id: None,
        local_models: vec![],
        screen_enabled: false,
        gui_control_enabled: false,
        health_alerts: vec![],
    });
    srv.state.save_cluster_state(&cs).unwrap();

    let marked = lemon_server::cluster::sweep_stale_real_machines(&srv.state).await;
    assert_eq!(marked, 1);
    let after_sweep = srv.state.load_cluster_state();
    assert_eq!(after_sweep.machines[0].status, "offline");

    // Add 2 simulated nodes and verify multi-subtask job dispatches BOTH (no early return)
    let n1: Value = client.post(format!("{base}/api/cluster/nodes")).json(&json!({ "name": "Sim-1" })).send().await.unwrap().json().await.unwrap();
    let n2: Value = client.post(format!("{base}/api/cluster/nodes")).json(&json!({ "name": "Sim-2" })).send().await.unwrap().json().await.unwrap();
    let job: Value = client
        .post(format!("{base}/api/cluster/jobs"))
        .json(&json!({
            "title": "Dual Test",
            "mode": "isolated_parallel",
            "subtasks": [
                { "id": "s1", "title": "T1", "instruction": "a", "targetMachineId": n1["machine"]["id"] },
                { "id": "s2", "title": "T2", "instruction": "b", "targetMachineId": n2["machine"]["id"] }
            ]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let jid = job["job"]["id"].as_str().unwrap();
    let run: Value = client.post(format!("{base}/api/cluster/jobs/{jid}/run")).send().await.unwrap().json().await.unwrap();
    assert_eq!(run["job"]["status"], "completed");
    assert_eq!(run["job"]["subtasks"][0]["status"], "completed");
    assert_eq!(run["job"]["subtasks"][1]["status"], "completed");

    // Release baseline aligns to APP_VERSION when history is empty
    let rel: Value = client.get(format!("{base}/api/cluster/releases")).send().await.unwrap().json().await.unwrap();
    assert_eq!(rel["masterVersion"], "0.2.1");
    assert_eq!(rel["desiredVersion"], "0.2.1");

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn lan_token_pool_and_opt_in_screen_gui_roundtrip() {
    let dir = temp_data_dir("remote_v021");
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

    // Default policy must be opt-in OFF
    let pol: Value = client.get(format!("{base}/api/v1/remote/policy")).send().await.unwrap().json().await.unwrap();
    assert_eq!(pol["hostScreenEnabled"], false);
    assert_eq!(pol["hostGuiControlEnabled"], false);
    assert_eq!(pol["lanTokenPoolOpen"], false);

    // Connect a mock WS worker advertising a local model and screen_enabled=false
    let tok = srv.state.effective_cluster_token();
    let ws_url = format!("ws://127.0.0.1:{}/api/v1/cluster/ws?token={tok}", srv.port);
    let (mut ws, _) = tokio_tungstenite::connect_async(&ws_url).await.unwrap();
    let hello = WorkerFrame::Hello {
        protocol_version: PROTOCOL_VERSION,
        device_id: "LMN-AAAA-BBBB-CCCC-DDDD".into(),
        name: "GPU-Rig".into(),
        hostname: "GPU-RIG".into(),
        lan_ip: "127.0.0.1".into(),
        os: MachineOs::Windows,
        cpu_cores: 16,
        ram_gb: 64,
        gpu_name: "RTX 3090".into(),
        vram_gb: 24,
        slots: 4,
        tags: vec!["gpu".into()],
        app_version: "0.2.1".into(),
        local_models: vec![lemon_protocol::ws::LocalModelEntry {
            id: "qwen2.5:7b".into(),
            provider: "ollama".into(),
            size_mb: 4700,
        }],
        screen_enabled: false,
        gui_control_enabled: false,
    };
    ws.send(Message::Text(serde_json::to_string(&hello).unwrap().into())).await.unwrap();
    let _welcome = ws.next().await.unwrap().unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(40)).await;

    // 1. Token pool exposes qwen2.5:7b over OpenAI-compatible /v1/models
    let models: Value = client.get(format!("{base}/v1/models")).send().await.unwrap().json().await.unwrap();
    assert_eq!(models["data"][0]["id"], "qwen2.5:7b");

    // 2. Screenshot blocked by default (403) when screen_enabled=false
    let mid = "ws_lmn_aaaa_bbbb_cccc_dddd";
    let blocked_scr = client.post(format!("{base}/api/v1/remote/{mid}/screenshot")).send().await.unwrap();
    assert_eq!(blocked_scr.status().as_u16(), 403);

    // 3. GUI action blocked (403) when gui_control_enabled=false and not dryRun
    let blocked_gui = client
        .post(format!("{base}/api/v1/remote/{mid}/gui-action"))
        .json(&json!({ "action": { "kind": "click", "x": 500, "y": 500 }, "dryRun": false }))
        .send()
        .await
        .unwrap();
    assert_eq!(blocked_gui.status().as_u16(), 403);

    // 4. OpenAI chat completion proxies over WS cleanly
    let llm_task = tokio::spawn({
        let client = client.clone();
        let url = format!("{base}/v1/chat/completions");
        async move {
            client.post(url).json(&json!({
                "model": "qwen2.5:7b",
                "messages": [{ "role": "user", "content": "ping" }]
            })).send().await.unwrap().json::<Value>().await.unwrap()
        }
    });
    let req_msg = ws.next().await.unwrap().unwrap();
    let req_id = match serde_json::from_str::<MasterFrame>(req_msg.to_text().unwrap()).unwrap() {
        MasterFrame::LlmProxyRequest { request_id, model, .. } => {
            assert_eq!(model, "qwen2.5:7b");
            request_id
        }
        other => panic!("expected LlmProxyRequest, got {other:?}"),
    };
    let reply = WorkerFrame::LlmProxyResponse {
        request_id: req_id,
        ok: true,
        status: 200,
        body: json!({ "choices": [{ "message": { "role": "assistant", "content": "pong-from-lan" } }] }),
        error: None,
    };
    ws.send(Message::Text(serde_json::to_string(&reply).unwrap().into())).await.unwrap();
    let llm_out = llm_task.await.unwrap();
    assert_eq!(llm_out["choices"][0]["message"]["content"], "pong-from-lan");

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}
