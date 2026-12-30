use std::collections::HashSet;
use std::sync::Arc;

use axum::extract::State;
use axum::Json;
use lemon_protocol::security::mask_secret;
use lemon_protocol::types::RuntimeSettings;
use serde::Deserialize;

use crate::state::AppState;

#[derive(Debug, Deserialize, Default)]
pub struct RuntimeSettingsPatch {
    #[serde(rename = "GEMINI_API_KEY")]
    pub gemini_api_key: Option<String>,
    #[serde(rename = "GEMINI_MODEL")]
    pub gemini_model: Option<String>,
    #[serde(rename = "LEMON_CLUSTER_TOKEN")]
    pub lemon_cluster_token: Option<String>,
    #[serde(rename = "DEEPSEEK_API_KEY")]
    pub deepseek_api_key: Option<String>,
    #[serde(rename = "DEEPSEEK_BASE_URL")]
    pub deepseek_base_url: Option<String>,
    #[serde(rename = "OPENAI_API_KEY")]
    pub openai_api_key: Option<String>,
    #[serde(rename = "OPENAI_BASE_URL")]
    pub openai_base_url: Option<String>,
    #[serde(rename = "OPENROUTER_API_KEY")]
    pub openrouter_api_key: Option<String>,
    #[serde(rename = "OLLAMA_BASE_URL")]
    pub ollama_base_url: Option<String>,
    #[serde(rename = "PUSH_WEBHOOK_URL")]
    pub push_webhook_url: Option<String>,
    #[serde(rename = "PUSH_DAILY_TIME")]
    pub push_daily_time: Option<String>,
    #[serde(rename = "ACTION_WORKSPACE_DIR")]
    pub action_workspace_dir: Option<String>,
    #[serde(default, rename = "clearKeys")]
    pub clear_keys: Vec<String>,
}

pub fn build_public_settings_json(state: &AppState) -> serde_json::Value {
    let gemini_key = state.pick_setting(|s| &s.gemini_api_key, "GEMINI_API_KEY", "");
    let deepseek_key = state.pick_setting(|s| &s.deepseek_api_key, "DEEPSEEK_API_KEY", "");
    let openai_key = state.pick_setting(|s| &s.openai_api_key, "OPENAI_API_KEY", "");
    let openrouter_key = state.pick_setting(|s| &s.openrouter_api_key, "OPENROUTER_API_KEY", "");
    let cluster_token = state.pick_setting(|s| &s.lemon_cluster_token, "LEMON_CLUSTER_TOKEN", "");
    let ollama_url = state.pick_setting(|s| &s.ollama_base_url, "OLLAMA_BASE_URL", "");
    let push_webhook = state.pick_setting(|s| &s.push_webhook_url, "PUSH_WEBHOOK_URL", "");
    let gemini_model = state.pick_setting(|s| &s.gemini_model, "GEMINI_MODEL", "gemini-helium");
    let openai_url = state.pick_setting(|s| &s.openai_base_url, "OPENAI_BASE_URL", "https://api.openai.com/v1");
    let deepseek_url = state.pick_setting(|s| &s.deepseek_base_url, "DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1");
    let push_daily_time = state.pick_setting(|s| &s.push_daily_time, "PUSH_DAILY_TIME", "");
    let action_ws = state.pick_setting(|s| &s.action_workspace_dir, "ACTION_WORKSPACE_DIR", "");

    serde_json::json!({
        "configured": {
            "GEMINI_API_KEY": !gemini_key.is_empty(),
            "DEEPSEEK_API_KEY": !deepseek_key.is_empty(),
            "OPENAI_API_KEY": !openai_key.is_empty(),
            "OPENROUTER_API_KEY": !openrouter_key.is_empty(),
            "OLLAMA_BASE_URL": !ollama_url.is_empty(),
            "LEMON_CLUSTER_TOKEN": !cluster_token.is_empty(),
            "PUSH_WEBHOOK_URL": !push_webhook.is_empty(),
        },
        "masked": {
            "GEMINI_API_KEY": mask_secret(&gemini_key),
            "DEEPSEEK_API_KEY": mask_secret(&deepseek_key),
            "OPENAI_API_KEY": mask_secret(&openai_key),
            "OPENROUTER_API_KEY": mask_secret(&openrouter_key),
            "LEMON_CLUSTER_TOKEN": mask_secret(&cluster_token),
            "PUSH_WEBHOOK_URL": mask_secret(&push_webhook),
        },
        "geminiModel": gemini_model,
        "ollamaBaseUrl": ollama_url,
        "openaiBaseUrl": openai_url,
        "deepseekBaseUrl": deepseek_url,
        "pushDailyTime": push_daily_time,
        "actionWorkspaceDir": action_ws,
        "clusterTokenConfigured": !cluster_token.is_empty(),
        "clusterTokenPreview": mask_secret(&cluster_token),
    })
}

pub async fn get_settings(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "settings": build_public_settings_json(&state),
        "dataDir": state.data_dir.to_string_lossy(),
        "networkInfo": state.network_info(),
    }))
}

pub async fn save_settings(
    State(state): State<Arc<AppState>>,
    Json(patch): Json<RuntimeSettingsPatch>,
) -> Json<serde_json::Value> {
    let mut next: RuntimeSettings = state.load_settings();
    let clears: HashSet<&str> = patch.clear_keys.iter().map(|s| s.as_str()).collect();

    if clears.contains("GEMINI_API_KEY") { next.gemini_api_key.clear(); }
    if clears.contains("GEMINI_MODEL") { next.gemini_model = "gemini-helium".to_string(); }
    if clears.contains("LEMON_CLUSTER_TOKEN") { next.lemon_cluster_token.clear(); }
    if clears.contains("DEEPSEEK_API_KEY") { next.deepseek_api_key.clear(); }
    if clears.contains("DEEPSEEK_BASE_URL") { next.deepseek_base_url = "https://api.deepseek.com/v1".to_string(); }
    if clears.contains("OPENAI_API_KEY") { next.openai_api_key.clear(); }
    if clears.contains("OPENAI_BASE_URL") { next.openai_base_url = "https://api.openai.com/v1".to_string(); }
    if clears.contains("OPENROUTER_API_KEY") { next.openrouter_api_key.clear(); }
    if clears.contains("OLLAMA_BASE_URL") { next.ollama_base_url.clear(); }
    if clears.contains("PUSH_WEBHOOK_URL") { next.push_webhook_url.clear(); }
    if clears.contains("PUSH_DAILY_TIME") { next.push_daily_time.clear(); }
    if clears.contains("ACTION_WORKSPACE_DIR") { next.action_workspace_dir.clear(); }

    let cap = |s: String| s.trim().chars().take(500).collect::<String>();
    // Secret keys: blank strings preserve existing secrets
    if let Some(v) = patch.gemini_api_key { let c = cap(v); if !c.is_empty() { next.gemini_api_key = c; } }
    if let Some(v) = patch.lemon_cluster_token { let c = cap(v); if !c.is_empty() { next.lemon_cluster_token = c; } }
    if let Some(v) = patch.deepseek_api_key { let c = cap(v); if !c.is_empty() { next.deepseek_api_key = c; } }
    if let Some(v) = patch.openai_api_key { let c = cap(v); if !c.is_empty() { next.openai_api_key = c; } }
    if let Some(v) = patch.openrouter_api_key { let c = cap(v); if !c.is_empty() { next.openrouter_api_key = c; } }
    if let Some(v) = patch.push_webhook_url { let c = cap(v); if !c.is_empty() { next.push_webhook_url = c; } }

    // Non-secret keys: apply directly
    if let Some(v) = patch.gemini_model { next.gemini_model = cap(v); }
    if let Some(v) = patch.deepseek_base_url { next.deepseek_base_url = cap(v); }
    if let Some(v) = patch.openai_base_url { next.openai_base_url = cap(v); }
    if let Some(v) = patch.ollama_base_url { next.ollama_base_url = cap(v); }
    if let Some(v) = patch.push_daily_time { next.push_daily_time = cap(v); }
    if let Some(v) = patch.action_workspace_dir { next.action_workspace_dir = cap(v); }

    if next.gemini_model.is_empty() { next.gemini_model = "gemini-helium".to_string(); }
    if next.deepseek_base_url.is_empty() { next.deepseek_base_url = "https://api.deepseek.com/v1".to_string(); }
    if next.openai_base_url.is_empty() { next.openai_base_url = "https://api.openai.com/v1".to_string(); }

    let _ = state.db.kv_set("settings", &next);

    Json(serde_json::json!({
        "settings": build_public_settings_json(&state),
        "dataDir": state.data_dir.to_string_lossy(),
        "networkInfo": state.network_info(),
    }))
}
