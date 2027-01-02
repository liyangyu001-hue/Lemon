use std::convert::Infallible;
use std::sync::Arc;
use std::time::Instant;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::Json;
use futures_util::stream::{self, Stream};
use futures_util::StreamExt;
use lemon_protocol::security::{extract_json_object, trim_context_for_query};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::state::AppState;

#[derive(Debug, Clone)]
pub struct ResolvedProvider {
    pub id: String,
    pub name: String,
    pub kind: &'static str, // "gemini" | "openai_compat"
    pub base_url: String,
    pub api_key: String,
    pub model: String,
}

fn provider_default_model(id: &str, state: &AppState) -> String {
    match id {
        "gemini" => state.pick_setting(|s| &s.gemini_model, "GEMINI_MODEL", "gemini-helium"),
        "deepseek" => "deepseek-chat".to_string(),
        "openai" => "gpt-4o-mini".to_string(),
        "openrouter" => "anthropic/claude-3.5-sonnet".to_string(),
        "ollama" => "qwen2.5:7b".to_string(),
        _ => "deepseek-chat".to_string(),
    }
}

pub fn list_providers_internal(state: &AppState) -> Vec<(String, String, String, String, bool, String, Vec<String>)> {
    let gemini_key = state.pick_setting(|s| &s.gemini_api_key, "GEMINI_API_KEY", "");
    let deepseek_key = state.pick_setting(|s| &s.deepseek_api_key, "DEEPSEEK_API_KEY", "");
    let openai_key = state.pick_setting(|s| &s.openai_api_key, "OPENAI_API_KEY", "");
    let openrouter_key = state.pick_setting(|s| &s.openrouter_api_key, "OPENROUTER_API_KEY", "");
    let ollama_url = state.pick_setting(|s| &s.ollama_base_url, "OLLAMA_BASE_URL", "");
    let gemini_model = state.pick_setting(|s| &s.gemini_model, "GEMINI_MODEL", "gemini-helium");

    vec![
        (
            "gemini".into(), "Google Gemini".into(), "Google".into(), "GEMINI_API_KEY".into(),
            !gemini_key.is_empty(), gemini_model.clone(),
            vec![gemini_model, "gemini-2.5-flash".into(), "gemini-2.5-pro".into()],
        ),
        (
            "deepseek".into(), "DeepSeek".into(), "DeepSeek".into(), "DEEPSEEK_API_KEY".into(),
            !deepseek_key.is_empty(), "deepseek-chat".into(),
            vec!["deepseek-chat".into(), "deepseek-reasoner".into()],
        ),
        (
            "openai".into(), "OpenAI".into(), "OpenAI".into(), "OPENAI_API_KEY".into(),
            !openai_key.is_empty(), "gpt-4o-mini".into(),
            vec!["gpt-4o-mini".into(), "gpt-4o".into()],
        ),
        (
            "openrouter".into(), "OpenRouter".into(), "OpenRouter".into(), "OPENROUTER_API_KEY".into(),
            !openrouter_key.is_empty(), "anthropic/claude-3.5-sonnet".into(),
            vec!["anthropic/claude-3.5-sonnet".into(), "openai/gpt-4o-mini".into(), "deepseek/deepseek-chat".into()],
        ),
        (
            "ollama".into(), "Ollama (Local)".into(), "Local".into(), "OLLAMA_BASE_URL".into(),
            !ollama_url.is_empty(), "qwen2.5:7b".into(),
            vec!["qwen2.5:7b".into(), "llama3.1:8b".into(), "deepseek-r1:8b".into()],
        ),
    ]
}

pub fn resolve_provider_chain(
    state: &AppState,
    preferred_id: Option<&str>,
    preferred_model: Option<&str>,
) -> Vec<ResolvedProvider> {
    let gemini_key = state.pick_setting(|s| &s.gemini_api_key, "GEMINI_API_KEY", "");
    let gemini_model = state.pick_setting(|s| &s.gemini_model, "GEMINI_MODEL", "gemini-helium");
    let deepseek_key = state.pick_setting(|s| &s.deepseek_api_key, "DEEPSEEK_API_KEY", "");
    let deepseek_url = state.pick_setting(|s| &s.deepseek_base_url, "DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1");
    let openai_key = state.pick_setting(|s| &s.openai_api_key, "OPENAI_API_KEY", "");
    let openai_url = state.pick_setting(|s| &s.openai_base_url, "OPENAI_BASE_URL", "https://api.openai.com/v1");
    let openrouter_key = state.pick_setting(|s| &s.openrouter_api_key, "OPENROUTER_API_KEY", "");
    let ollama_url = state.pick_setting(|s| &s.ollama_base_url, "OLLAMA_BASE_URL", "");

    let mut all = Vec::new();
    if !deepseek_key.is_empty() {
        all.push(ResolvedProvider {
            id: "deepseek".into(), name: "DeepSeek".into(), kind: "openai_compat",
            base_url: deepseek_url.trim_end_matches('/').to_string(),
            api_key: deepseek_key, model: "deepseek-chat".into(),
        });
    }
    if !gemini_key.is_empty() {
        all.push(ResolvedProvider {
            id: "gemini".into(), name: "Google Gemini".into(), kind: "gemini",
            base_url: "https://generativelanguage.googleapis.com/v1beta".into(),
            api_key: gemini_key, model: gemini_model,
        });
    }
    if !openai_key.is_empty() {
        all.push(ResolvedProvider {
            id: "openai".into(), name: "OpenAI".into(), kind: "openai_compat",
            base_url: openai_url.trim_end_matches('/').to_string(),
            api_key: openai_key, model: "gpt-4o-mini".into(),
        });
    }
    if !openrouter_key.is_empty() {
        all.push(ResolvedProvider {
            id: "openrouter".into(), name: "OpenRouter".into(), kind: "openai_compat",
            base_url: "https://openrouter.ai/api/v1".into(),
            api_key: openrouter_key, model: "anthropic/claude-3.5-sonnet".into(),
        });
    }
    if !ollama_url.is_empty() {
        let base = ollama_url.trim_end_matches('/');
        let compat = if base.ends_with("/v1") { base.to_string() } else { format!("{base}/v1") };
        all.push(ResolvedProvider {
            id: "ollama".into(), name: "Ollama (Local)".into(), kind: "openai_compat",
            base_url: compat, api_key: "ollama".into(), model: "qwen2.5:7b".into(),
        });
    }

    if let Some(pref) = preferred_id.filter(|s| !s.trim().is_empty()) {
        if let Some(pos) = all.iter().position(|p| p.id == pref) {
            let mut chosen = all.remove(pos);
            if let Some(m) = preferred_model.filter(|s| !s.trim().is_empty()) {
                chosen.model = m.trim().to_string();
            } else {
                chosen.model = provider_default_model(&chosen.id, state);
            }
            all.insert(0, chosen);
        }
    }
    all
}

fn append_locale_hint(system_prompt: &str, locale: Option<&str>) -> String {
    let lang = match locale.map(|s| s.trim()).unwrap_or("") {
        "zh-TW" => "Traditional Chinese (繁體中文)",
        "en" => "English",
        "ja" => "Japanese (日本語)",
        "ko" => "Korean (한국어)",
        "es" => "Spanish (Español)",
        "fr" => "French (Français)",
        "de" => "German (Deutsch)",
        "pt" => "Portuguese (Português)",
        _ => return system_prompt.to_string(),
    };
    format!("{system_prompt}\n\nRespond in {lang}. Keep any JSON keys in English exactly as requested.")
}

fn build_context_prompt(ctx: Option<&Value>, user_query: &str) -> String {
    let Some(ctx) = ctx else { return String::new() };
    let mut parts = Vec::new();
    if let Some(name) = ctx.get("companyName").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        let mission = ctx.get("companyMission").and_then(|v| v.as_str()).unwrap_or("未设置");
        parts.push(format!("当前虚拟公司：{name}（使命：{mission}）"));
    }
    if let Some(agents) = ctx.get("agents").and_then(|v| v.as_array()) {
        if !agents.is_empty() {
            let lines: Vec<String> = agents
                .iter()
                .take(10)
                .map(|a| {
                    let n = a.get("name").and_then(|v| v.as_str()).unwrap_or("Agent");
                    let r = a.get("role").and_then(|v| v.as_str()).unwrap_or("");
                    let d = a.get("department").and_then(|v| v.as_str()).unwrap_or("");
                    format!("- {n}（{r} / {d}）")
                })
                .collect();
            parts.push(format!("已配置智能体团队：\n{}", lines.join("\n")));
        }
    }
    if let Some(notes) = ctx.get("notes").and_then(|v| v.as_array()) {
        if !notes.is_empty() {
            let tuples: Vec<(String, String, String)> = notes
                .iter()
                .take(8)
                .map(|n| {
                    (
                        n.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        n.get("folder").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        n.get("snippet").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    )
                })
                .collect();
            let (trimmed, saved_pct) = trim_context_for_query(user_query, &tuples, 900);
            if !trimmed.is_empty() {
                let lines: Vec<String> = trimmed
                    .into_iter()
                    .map(|(t, f, e)| format!("- 《{t}》（{f}）：{e}"))
                    .collect();
                parts.push(format!("相关笔记精剪片段（省 {saved_pct}% 上下文）：\n{}", lines.join("\n")));
            }
        }
    }
    if let Some(events) = ctx.get("events").and_then(|v| v.as_array()) {
        if !events.is_empty() {
            let lines: Vec<String> = events
                .iter()
                .take(8)
                .map(|e| {
                    let title = e.get("title").and_then(|v| v.as_str()).unwrap_or("");
                    let date = e.get("date").and_then(|v| v.as_str()).unwrap_or("");
                    let st = e.get("startTime").and_then(|v| v.as_str()).unwrap_or("");
                    let et = e.get("endTime").and_then(|v| v.as_str()).unwrap_or("");
                    format!("- {date} {st}-{et} {title}")
                })
                .collect();
            parts.push(format!("近期日程：\n{}", lines.join("\n")));
        }
    }
    parts.join("\n\n")
}

pub fn build_agent_space_context(state: &AppState, agent_id: &str) -> String {
    let snap = state.db.get_agent_space(agent_id);
    if snap.memories.is_empty() && snap.skills.is_empty() {
        return String::new();
    }
    let mut sections = Vec::new();
    if !snap.memories.is_empty() {
        let lines: Vec<String> = snap
            .memories
            .iter()
            .take(10)
            .map(|m| {
                let badge = if m.pinned { "[置顶]" } else { "[记忆]" };
                format!("- {badge} {}：{}", m.title, m.content.replace('\n', " "))
            })
            .collect();
        sections.push(format!("【专属长期记忆】\n{}", lines.join("\n")));
    }
    let enabled_skills: Vec<_> = snap.skills.iter().filter(|s| s.enabled).take(6).collect();
    if !enabled_skills.is_empty() {
        let lines: Vec<String> = enabled_skills
            .into_iter()
            .map(|s| format!("- {}：{}", s.name, s.instructions.replace('\n', " ")))
            .collect();
        sections.push(format!("【已启用专属技能】\n{}", lines.join("\n")));
    }
    sections.join("\n\n").chars().take(1800).collect()
}

pub async fn generate_text_unified(
    state: &AppState,
    system_prompt: &str,
    user_prompt: &str,
    history: &[(String, String)],
    preferred_provider: Option<&str>,
    preferred_model: Option<&str>,
    temperature: f32,
) -> Result<(String, ResolvedProvider), String> {
    let chain = resolve_provider_chain(state, preferred_provider, preferred_model);
    if chain.is_empty() {
        return Err("尚未配置任何 AI 模型密钥，请在左下角「设置」中填写 DeepSeek / Gemini / OpenAI / Ollama。".into());
    }
    let mut last_err = String::new();
    for prov in chain {
        match call_provider_once(&state.http_client, &prov, system_prompt, user_prompt, history, temperature).await {
            Ok(text) => return Ok((text, prov)),
            Err(e) => last_err = format!("{}: {e}", prov.name),
        }
    }
    Err(format!("所有模型通道调用失败：{last_err}"))
}

async fn call_provider_once(
    client: &reqwest::Client,
    prov: &ResolvedProvider,
    system_prompt: &str,
    user_prompt: &str,
    history: &[(String, String)],
    temperature: f32,
) -> Result<String, String> {
    if prov.kind == "gemini" {
        let url = format!("{}/models/{}:generateContent?key={}", prov.base_url, prov.model, prov.api_key);
        let mut contents = Vec::new();
        for (role, text) in history {
            let r = if role == "assistant" { "model" } else { "user" };
            contents.push(json!({ "role": r, "parts": [{ "text": text }] }));
        }
        contents.push(json!({ "role": "user", "parts": [{ "text": user_prompt }] }));
        let body = json!({
            "systemInstruction": { "parts": [{ "text": system_prompt }] },
            "contents": contents,
            "generationConfig": { "temperature": temperature }
        });
        let resp = client.post(&url).json(&body).send().await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            let code = resp.status();
            let t = resp.text().await.unwrap_or_default();
            return Err(format!("HTTP {code}: {}", t.chars().take(240).collect::<String>()));
        }
        let v: Value = resp.json().await.map_err(|e| e.to_string())?;
        let text = v["candidates"][0]["content"]["parts"][0]["text"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_string();
        if text.is_empty() {
            return Err("empty Gemini response".into());
        }
        Ok(text)
    } else {
        let url = format!("{}/chat/completions", prov.base_url);
        let mut messages = vec![json!({ "role": "system", "content": system_prompt })];
        for (role, text) in history {
            let r = if role == "assistant" { "assistant" } else { "user" };
            messages.push(json!({ "role": r, "content": text }));
        }
        messages.push(json!({ "role": "user", "content": user_prompt }));
        let body = json!({
            "model": prov.model,
            "messages": messages,
            "temperature": temperature
        });
        let resp = client
            .post(&url)
            .bearer_auth(&prov.api_key)
            .json(&body)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            let code = resp.status();
            let t = resp.text().await.unwrap_or_default();
            return Err(format!("HTTP {code}: {}", t.chars().take(240).collect::<String>()));
        }
        let v: Value = resp.json().await.map_err(|e| e.to_string())?;
        let text = v["choices"][0]["message"]["content"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_string();
        if text.is_empty() {
            return Err("empty OpenAI-compat response".into());
        }
        Ok(text)
    }
}

// --- Handlers ---

pub async fn get_ai_status(State(state): State<Arc<AppState>>) -> Json<Value> {
    let chain = resolve_provider_chain(&state, None, None);
    let active = chain.first();
    Json(json!({
        "ready": active.is_some(),
        "activeProviderId": active.map(|p| p.id.as_str()),
        "activeProviderName": active.map(|p| p.name.as_str()).unwrap_or("未配置"),
        "activeModel": active.map(|p| p.model.as_str()).unwrap_or(""),
        "configuredCount": chain.len(),
        "configuredProviders": chain.iter().map(|p| p.id.clone()).collect::<Vec<_>>(),
    }))
}

pub async fn get_hive_providers(State(state): State<Arc<AppState>>) -> Json<Value> {
    let providers: Vec<Value> = list_providers_internal(&state)
        .into_iter()
        .map(|(id, name, vendor, env_var, configured, default_model, models)| {
            json!({
                "id": id,
                "name": name,
                "vendor": vendor,
                "envVar": env_var,
                "configured": configured,
                "defaultModel": default_model,
                "models": models,
            })
        })
        .collect();
    Json(json!({ "providers": providers }))
}

pub async fn discover_local_models() -> Json<Value> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(1500))
        .build()
        .unwrap_or_default();

    let ollama_fut = async {
        let url = "http://127.0.0.1:11434";
        let resp = client.get(format!("{url}/api/tags")).send().await.ok()?;
        let v: Value = resp.json().await.ok()?;
        let models: Vec<String> = v["models"]
            .as_array()?
            .iter()
            .filter_map(|m| m["name"].as_str().map(|s| s.to_string()))
            .collect();
        Some((url.to_string(), models))
    };
    let lmstudio_fut = async {
        let url = "http://127.0.0.1:1234";
        let resp = client.get(format!("{url}/v1/models")).send().await.ok()?;
        let v: Value = resp.json().await.ok()?;
        let models: Vec<String> = v["data"]
            .as_array()?
            .iter()
            .filter_map(|m| m["id"].as_str().map(|s| s.to_string()))
            .collect();
        Some((url.to_string(), models))
    };

    let (ollama, lm) = tokio::join!(ollama_fut, lmstudio_fut);
    let recommended = if ollama.is_some() {
        "http://127.0.0.1:11434"
    } else if lm.is_some() {
        "http://127.0.0.1:1234/v1"
    } else {
        ""
    };

    Json(json!({
        "ollama": {
            "online": ollama.is_some(),
            "url": "http://127.0.0.1:11434",
            "models": ollama.map(|(_, m)| m).unwrap_or_default(),
        },
        "lmStudio": {
            "online": lm.is_some(),
            "url": "http://127.0.0.1:1234",
            "models": lm.map(|(_, m)| m).unwrap_or_default(),
        },
        "recommendedBaseUrl": recommended,
        "installHint": "未检测到本地模型时，可安装 Ollama 并运行 ollama run qwen2.5:7b，或在 LM Studio 开启 Local Server。",
    }))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ChatPayload {
    pub message: String,
    #[serde(default)]
    pub history: Vec<HistoryItem>,
    #[serde(default)]
    pub context: Option<Value>,
    #[serde(default)]
    pub locale: Option<String>,
    #[serde(default)]
    pub target_agent_id: Option<String>,
    #[serde(default)]
    pub target_agent: Option<TargetAgentMeta>,
}

#[derive(Deserialize, Default)]
pub struct HistoryItem {
    pub role: String,
    pub content: String,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TargetAgentMeta {
    pub name: Option<String>,
    pub role: Option<String>,
    pub department: Option<String>,
    pub system_prompt: Option<String>,
    pub personality: Option<String>,
    pub personality_note: Option<String>,
    pub thinking_style: Option<String>,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub temperature: Option<f32>,
}

fn build_chat_system_prompt(state: &AppState, body: &ChatPayload) -> String {
    let mut sys = if let Some(ag) = &body.target_agent {
        let name = ag.name.as_deref().unwrap_or("Lemon");
        let role = ag.role.as_deref().unwrap_or("AI 协作助手");
        let sp = ag.system_prompt.as_deref().unwrap_or("");
        let p = ag.personality.as_deref().unwrap_or("");
        let pn = ag.personality_note.as_deref().unwrap_or("");
        format!(
            "你是 {name}（{role}）。{sp}\n性格特征：{p} {pn}\n请保持结构化、务实、可直接执行的回复。"
        )
    } else {
        "你是 Lemon — 个人参谋长与多智能体水果工作室 CEO。请结合用户的笔记、日程与团队状态，给出清晰、精炼、可直接执行的建议。".to_string()
    };

    if let Some(aid) = body.target_agent_id.as_deref() {
        let space_ctx = build_agent_space_context(state, aid);
        if !space_ctx.is_empty() {
            sys.push_str("\n\n");
            sys.push_str(&space_ctx);
        }
    }
    let ctx_str = build_context_prompt(body.context.as_ref(), &body.message);
    if !ctx_str.is_empty() {
        sys.push_str("\n\n");
        sys.push_str(&ctx_str);
    }
    append_locale_hint(&sys, body.locale.as_deref())
}

pub async fn ai_chat(State(state): State<Arc<AppState>>, Json(body): Json<ChatPayload>) -> Response {
    let sys = build_chat_system_prompt(&state, &body);
    let hist: Vec<(String, String)> = body.history.iter().map(|h| (h.role.clone(), h.content.clone())).collect();
    let pref_p = body.target_agent.as_ref().and_then(|a| a.provider_id.as_deref());
    let pref_m = body.target_agent.as_ref().and_then(|a| a.model_id.as_deref());
    let temp = body.target_agent.as_ref().and_then(|a| a.temperature).unwrap_or(0.6);

    match generate_text_unified(&state, &sys, &body.message, &hist, pref_p, pref_m, temp).await {
        Ok((reply, prov)) => Json(json!({
            "reply": reply,
            "usedProviderId": prov.id,
            "usedProvider": prov.name,
            "usedModel": prov.model,
        }))
        .into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

pub async fn ai_chat_stream(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ChatPayload>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let sys = build_chat_system_prompt(&state, &body);
    let hist: Vec<(String, String)> = body.history.iter().map(|h| (h.role.clone(), h.content.clone())).collect();
    let pref_p = body.target_agent.as_ref().and_then(|a| a.provider_id.clone());
    let pref_m = body.target_agent.as_ref().and_then(|a| a.model_id.clone());
    let temp = body.target_agent.as_ref().and_then(|a| a.temperature).unwrap_or(0.6);
    let msg = body.message.clone();

    let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<Event>();
    tokio::spawn(async move {
        let chain = resolve_provider_chain(&state, pref_p.as_deref(), pref_m.as_deref());
        let Some(prov) = chain.into_iter().next() else {
            let _ = tx.send(Event::default().data(json!({ "type": "error", "error": "尚未配置 AI 模型密钥" }).to_string()));
            return;
        };
        let _ = tx.send(Event::default().data(json!({
            "type": "meta",
            "providerId": prov.id,
            "provider": prov.name,
            "model": prov.model,
        }).to_string()));

        if prov.kind == "openai_compat" {
            let url = format!("{}/chat/completions", prov.base_url);
            let mut messages = vec![json!({ "role": "system", "content": sys })];
            for (r, c) in &hist {
                messages.push(json!({ "role": if r == "assistant" { "assistant" } else { "user" }, "content": c }));
            }
            messages.push(json!({ "role": "user", "content": msg }));
            let req_body = json!({
                "model": prov.model,
                "messages": messages,
                "temperature": temp,
                "stream": true
            });
            match state.http_client.post(&url).bearer_auth(&prov.api_key).json(&req_body).send().await {
                Ok(resp) if resp.status().is_success() => {
                    let mut byte_stream = resp.bytes_stream();
                    let mut buf = String::new();
                    while let Some(chunk) = byte_stream.next().await {
                        let Ok(bytes) = chunk else { break };
                        buf.push_str(&String::from_utf8_lossy(&bytes));
                        while let Some(pos) = buf.find('\n') {
                            let line = buf[..pos].trim().to_string();
                            buf.drain(..=pos);
                            if let Some(data) = line.strip_prefix("data:") {
                                let d = data.trim();
                                if d == "[DONE]" {
                                    let _ = tx.send(Event::default().data(json!({ "type": "done" }).to_string()));
                                    return;
                                }
                                if let Ok(v) = serde_json::from_str::<Value>(d) {
                                    if let Some(delta) = v["choices"][0]["delta"]["content"].as_str() {
                                        if !delta.is_empty() {
                                            let _ = tx.send(Event::default().data(json!({ "type": "delta", "text": delta }).to_string()));
                                        }
                                    }
                                }
                            }
                        }
                    }
                    let _ = tx.send(Event::default().data(json!({ "type": "done" }).to_string()));
                    return;
                }
                _ => {
                    // Fallback to non-streaming call
                }
            }
        }

        // Gemini or fallback non-streaming -> emit cleanly
        match call_provider_once(&state.http_client, &prov, &sys, &msg, &hist, temp).await {
            Ok(text) => {
                let _ = tx.send(Event::default().data(json!({ "type": "delta", "text": text }).to_string()));
                let _ = tx.send(Event::default().data(json!({ "type": "done" }).to_string()));
            }
            Err(e) => {
                let _ = tx.send(Event::default().data(json!({ "type": "error", "error": e }).to_string()));
            }
        }
    });

    let stream = tokio_stream::wrappers::UnboundedReceiverStream::new(rx).map(Ok::<_, Infallible>);
    Sse::new(stream).keep_alive(KeepAlive::default())
}

pub async fn note_assist(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let mode = body["mode"].as_str().unwrap_or("summarize");
    let title = body["title"].as_str().unwrap_or("");
    let content = body["content"].as_str().unwrap_or("");
    let sys = "你是 Lemon 笔记智能整理助手。";
    let prompt = match mode {
        "structure" => format!("请将以下笔记整理为清晰的 Markdown 结构化提纲：\n标题：{title}\n内容：{content}"),
        "extract_actions" => format!("请从以下笔记提取 JSON 对象：{{\"summary\":\"...\",\"tags\":[\"...\"],\"suggestedTasks\":[{{\"title\":\"...\",\"description\":\"...\",\"priority\":\"high\"}}]}}\n标题：{title}\n内容：{content}"),
        _ => format!("请用 3-5 条要点总结以下笔记：\n标题：{title}\n内容：{content}"),
    };
    match generate_text_unified(&state, sys, &prompt, &[], None, None, 0.3).await {
        Ok((text, _)) => {
            if mode == "extract_actions" {
                let extracted = extract_json_object(&text).unwrap_or_else(|| json!({ "summary": text, "tags": [], "suggestedTasks": [] }));
                Json(json!({ "mode": mode, "extracted": extracted })).into_response()
            } else {
                Json(json!({ "mode": mode, "result": text })).into_response()
            }
        }
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

pub async fn schedule_assist(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let prompt = format!("请根据以下今日日程与任务，生成精炼的晨间简报与时间安排建议：\n{}", body);
    match generate_text_unified(&state, "你是 Lemon 日程参谋长。", &prompt, &[], None, None, 0.4).await {
        Ok((brief, _)) => Json(json!({ "brief": brief })).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

pub async fn agent_run(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let ag = &body["agent"];
    let task = &body["task"];
    let aid = ag["id"].as_str().unwrap_or("agent_chief").to_string();
    let name = ag["name"].as_str().unwrap_or("Agent").to_string();
    let role = ag["role"].as_str().unwrap_or("").to_string();
    let sp = ag["systemPrompt"].as_str().unwrap_or("").to_string();
    let task_title = task["title"].as_str().unwrap_or("").to_string();
    let task_desc = task["description"].as_str().unwrap_or("").to_string();
    let pref_p = body["hiveBinding"]["providerId"].as_str().map(|s| s.to_string());
    let pref_m = body["hiveBinding"]["modelId"].as_str().map(|s| s.to_string());

    let goal = format!(
        "任务：{task_title}\n说明：{task_desc}\n请按需使用工作区或记忆工具完成核验，并输出可直接交付的完整成果。"
    );
    let autonomy_level = body["autonomyLevel"]
        .as_str()
        .unwrap_or(lemon_protocol::harness::AUTONOMY_L1_WORKSPACE)
        .to_string();
    let req = lemon_protocol::harness::StartRunRequest {
        agent_id: aid.clone(),
        agent_name: name.clone(),
        agent_role: role.clone(),
        goal,
        autonomy_level,
        max_steps: body["maxSteps"].as_u64().map(|v| v as u32).or(Some(8)),
        system_prompt: if sp.trim().is_empty() { None } else { Some(sp.clone()) },
        trigger: Some("company_task".into()),
        provider_id: pref_p.clone(),
        model_id: pref_m.clone(),
    };

    match crate::harness::execute_harness_run_sync(state.clone(), req, 0).await {
        Ok(run) if run.status == "completed" && !run.final_summary.trim().is_empty() => {
            return Json(json!({
                "deliverable": run.final_summary,
                "runId": run.id,
                "toolCallsCount": run.tool_calls_count,
                "artifacts": run.artifacts,
                "verified": run.verified,
                "criticScore": run.critic_score,
                "usedProvider": run.used_provider.unwrap_or_default(),
                "usedModel": run.used_model.unwrap_or_default(),
                "fellBackToGemini": false,
            }))
            .into_response();
        }
        _ => {
            // Graceful fallback to direct single-shot generation so existing callers stay resilient
        }
    }

    let space_ctx = if !aid.is_empty() { build_agent_space_context(&state, &aid) } else { String::new() };
    let sys = format!("你是 {name}（{role}）。{sp}\n{space_ctx}");
    let prompt = format!("任务：{task_title}\n说明：{task_desc}\n请输出可直接交付的完整成果。");
    match generate_text_unified(&state, &sys, &prompt, &[], pref_p.as_deref(), pref_m.as_deref(), 0.5).await {
        Ok((deliverable, prov)) => Json(json!({
            "deliverable": deliverable,
            "usedProvider": prov.name,
            "usedModel": prov.model,
            "fellBackToGemini": false,
        })).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

pub async fn auto_assign(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let agents = body["agents"].as_array().cloned().unwrap_or_default();
    let first_id = agents.first().and_then(|a| a["id"].as_str()).unwrap_or("agent_chief").to_string();
    let prompt = format!("请只返回 JSON：{{\"agentId\":\"...\",\"reason\":\"...\"}}\n任务：{}\n{}\n候选团队：{}", body["title"], body["description"], json!(agents));
    match generate_text_unified(&state, "你是公司任务派单官。", &prompt, &[], None, None, 0.2).await {
        Ok((text, _)) => {
            let v = extract_json_object(&text).unwrap_or_else(|| json!({ "agentId": first_id, "reason": "默认指派" }));
            Json(v).into_response()
        }
        Err(_) => Json(json!({ "agentId": first_id, "reason": "离线默认指派" })).into_response(),
    }
}

fn estimate_tokens(text: &str) -> usize {
    let cjk = text.chars().filter(|c| *c >= '\u{4e00}' && *c <= '\u{9fff}').count();
    let other = text.chars().count().saturating_sub(cjk);
    (cjk as f64 * 1.2 + other as f64 / 3.8).ceil() as usize
}

pub async fn cowork_turn(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let topic = body["topic"].as_str().unwrap_or("协作议题");
    let prompt = body["prompt"].as_str().unwrap_or("");
    let locale = body["locale"].as_str();
    let agents = body["agents"].as_array().cloned().unwrap_or_default();
    let mut turns = Vec::new();
    let mut transcript = String::new();
    let mut total_ms = 0u64;
    let mut total_tokens = 0usize;
    let mut total_chars = 0usize;
    let mut last_provider = String::new();
    let mut last_model = String::new();

    for (idx, ag) in agents.iter().take(6).enumerate() {
        let aid = ag["id"].as_str().unwrap_or("agent").to_string();
        let name = ag["name"].as_str().unwrap_or("Fruit").to_string();
        let role = ag["role"].as_str().unwrap_or("").to_string();
        let sp = ag["systemPrompt"].as_str().unwrap_or("");
        let sys = append_locale_hint(&format!("你是 {name}（{role}）。{sp}\n{}", build_agent_space_context(&state, &aid)), locale);
        let user_msg = format!("议题：{topic}\n目标：{prompt}\n此前发言：\n{transcript}\n请简短有力地发表你的专业看法（120-260字）。");
        let start = Instant::now();
        let (content, prov) = match generate_text_unified(&state, &sys, &user_msg, &[], ag["providerId"].as_str(), ag["modelId"].as_str(), 0.65).await {
            Ok(r) => r,
            Err(e) => return (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
        };
        let ms = start.elapsed().as_millis() as u64;
        let tok = estimate_tokens(&content);
        total_ms += ms;
        total_tokens += tok;
        total_chars += content.chars().count();
        last_provider = prov.name.clone();
        last_model = prov.model.clone();
        transcript.push_str(&format!("\n{name}({role}): {content}\n"));
        turns.push(json!({
            "turnId": format!("turn_{idx}_{}", uuid::Uuid::new_v4().simple()),
            "agentId": aid,
            "senderName": name,
            "senderRole": role,
            "content": content,
            "durationMs": ms,
            "approxTokens": tok,
            "personality": ag["personality"],
            "thinkingStyle": ag["thinkingStyle"],
            "usedProvider": prov.name,
            "usedModel": prov.model,
        }));
    }

    let synth_sys = append_locale_hint("你是会议汇总参谋长，输出结论与可执行清单。", locale);
    let summary = generate_text_unified(&state, &synth_sys, &format!("议题：{topic}\n讨论记录：\n{transcript}\n请总结核心共识与 3 条可执行行动项。"), &[], None, None, 0.35)
        .await
        .map(|(s, _)| s)
        .unwrap_or_else(|_| "汇总已完成。".into());

    let per_agent: Vec<Value> = turns
        .iter()
        .map(|t| {
            let share = if total_chars > 0 {
                ((t["content"].as_str().unwrap_or("").chars().count() as f64 / total_chars as f64) * 100.0).round()
            } else {
                0.0
            };
            json!({
                "agentId": t["agentId"],
                "senderName": t["senderName"],
                "senderRole": t["senderRole"],
                "turns": 1,
                "chars": t["content"].as_str().unwrap_or("").chars().count(),
                "approxTokens": t["approxTokens"],
                "durationMs": t["durationMs"],
                "sharePct": share,
                "personality": t["personality"],
                "thinkingStyle": t["thinkingStyle"],
            })
        })
        .collect();

    Json(json!({
        "turns": turns,
        "summary": summary,
        "stats": {
            "totalTurns": turns.len(),
            "totalChars": total_chars,
            "totalApproxTokens": total_tokens,
            "totalDurationMs": total_ms,
            "perAgent": per_agent,
        },
        "usedProvider": last_provider,
        "usedModel": last_model,
    }))
    .into_response()
}

pub async fn cowork_stream(
    State(state): State<Arc<AppState>>,
    Json(body): Json<Value>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<Event>();
    tokio::spawn(async move {
        let topic = body["topic"].as_str().unwrap_or("协作议题").to_string();
        let prompt = body["prompt"].as_str().unwrap_or("").to_string();
        let locale = body["locale"].as_str().map(|s| s.to_string());
        let agents = body["agents"].as_array().cloned().unwrap_or_default();
        let total_steps = agents.len().max(1);
        let mut turns = Vec::new();
        let mut transcript = String::new();
        let mut total_ms = 0u64;
        let mut total_tokens = 0usize;
        let mut total_chars = 0usize;
        let mut last_provider = String::new();
        let mut last_model = String::new();

        for (idx, ag) in agents.iter().take(6).enumerate() {
            let aid = ag["id"].as_str().unwrap_or("agent").to_string();
            let name = ag["name"].as_str().unwrap_or("Fruit").to_string();
            let role = ag["role"].as_str().unwrap_or("").to_string();
            let pct = (((idx) as f64 / total_steps as f64) * 85.0).round() as u32;
            let _ = tx.send(Event::default().data(json!({
                "type": "step_start",
                "agentId": aid,
                "senderName": name,
                "senderRole": role,
                "step": idx + 1,
                "totalSteps": total_steps,
                "progressPct": pct,
                "action": "thinking",
                "expression": "focused",
                "activity": format!("{name} 正在思考议题..."),
            }).to_string()));

            let sp = ag["systemPrompt"].as_str().unwrap_or("");
            let sys = append_locale_hint(&format!("你是 {name}（{role}）。{sp}\n{}", build_agent_space_context(&state, &aid)), locale.as_deref());
            let user_msg = format!("议题：{topic}\n目标：{prompt}\n此前发言：\n{transcript}\n请简短有力发表专业观点（120-260字）。");
            let start = Instant::now();
            match generate_text_unified(&state, &sys, &user_msg, &[], ag["providerId"].as_str(), ag["modelId"].as_str(), 0.65).await {
                Ok((content, prov)) => {
                    let ms = start.elapsed().as_millis() as u64;
                    let tok = estimate_tokens(&content);
                    total_ms += ms;
                    total_tokens += tok;
                    total_chars += content.chars().count();
                    last_provider = prov.name.clone();
                    last_model = prov.model.clone();
                    transcript.push_str(&format!("\n{name}({role}): {content}\n"));
                    let turn = json!({
                        "turnId": format!("turn_{idx}_{}", uuid::Uuid::new_v4().simple()),
                        "agentId": aid,
                        "senderName": name,
                        "senderRole": role,
                        "content": content,
                        "durationMs": ms,
                        "approxTokens": tok,
                        "personality": ag["personality"],
                        "thinkingStyle": ag["thinkingStyle"],
                        "usedProvider": prov.name,
                        "usedModel": prov.model,
                    });
                    let _ = tx.send(Event::default().data(json!({
                        "type": "agent_turn",
                        "agentId": aid,
                        "senderName": name,
                        "senderRole": role,
                        "turn": turn,
                        "progressPct": (((idx + 1) as f64 / total_steps as f64) * 85.0).round() as u32,
                    }).to_string()));
                    turns.push(turn);
                }
                Err(e) => {
                    let _ = tx.send(Event::default().data(json!({ "type": "error", "error": e }).to_string()));
                    return;
                }
            }
        }

        let _ = tx.send(Event::default().data(json!({ "type": "synth_start", "progressPct": 90 }).to_string()));
        let synth_sys = append_locale_hint("你是会议汇总参谋长，输出结论与可执行清单。", locale.as_deref());
        let summary = generate_text_unified(&state, &synth_sys, &format!("议题：{topic}\n讨论记录：\n{transcript}\n请总结核心共识与 3 条可执行行动项。"), &[], None, None, 0.35)
            .await
            .map(|(s, _)| s)
            .unwrap_or_else(|_| "汇总已完成。".into());
        let per_agent: Vec<Value> = turns
            .iter()
            .map(|t| {
                let c = t["content"].as_str().unwrap_or("").chars().count();
                let share = if total_chars > 0 { ((c as f64 / total_chars as f64) * 100.0).round() } else { 0.0 };
                json!({
                    "agentId": t["agentId"], "senderName": t["senderName"], "senderRole": t["senderRole"],
                    "turns": 1, "chars": c, "approxTokens": t["approxTokens"], "durationMs": t["durationMs"],
                    "sharePct": share, "personality": t["personality"], "thinkingStyle": t["thinkingStyle"],
                })
            })
            .collect();
        let _ = tx.send(Event::default().data(json!({
            "type": "done",
            "summary": summary,
            "stats": {
                "totalTurns": turns.len(),
                "totalChars": total_chars,
                "totalApproxTokens": total_tokens,
                "totalDurationMs": total_ms,
                "perAgent": per_agent,
            },
            "usedProvider": last_provider,
            "usedModel": last_model,
            "progressPct": 100,
        }).to_string()));
    });

    Sse::new(stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|ev| (Ok::<_, Infallible>(ev), rx))
    }))
    .keep_alive(KeepAlive::default())
}

pub async fn workflow_step(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let ag = &body["agent"];
    let sys = format!("你是 {}（{}）。{}", ag["name"].as_str().unwrap_or("Agent"), ag["role"].as_str().unwrap_or(""), ag["systemPrompt"].as_str().unwrap_or(""));
    let prompt = format!(
        "工作流：{}\n当前步骤：{}\n指令：{}\n上一步输出：{}",
        body["workflowName"].as_str().unwrap_or(""),
        body["stepTitle"].as_str().unwrap_or(""),
        body["instruction"].as_str().unwrap_or(""),
        body["previousOutput"].as_str().unwrap_or("")
    );
    match generate_text_unified(&state, &sys, &prompt, &[], None, None, 0.5).await {
        Ok((output, _)) => Json(json!({ "output": output })).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}
