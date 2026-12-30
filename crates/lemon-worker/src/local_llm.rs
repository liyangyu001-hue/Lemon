use std::time::Duration;

use lemon_protocol::ws::LocalModelEntry;
use serde_json::Value;

const OLLAMA_BASE: &str = "http://127.0.0.1:11434";
const LM_STUDIO_BASE: &str = "http://127.0.0.1:1234";

pub async fn discover_local_models() -> Vec<LocalModelEntry> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(1200))
        .build()
        .unwrap_or_default();

    let ollama_fut = async {
        let resp = client.get(format!("{OLLAMA_BASE}/api/tags")).send().await.ok()?;
        let v: Value = resp.json().await.ok()?;
        let mut out = Vec::new();
        for m in v["models"].as_array()? {
            let Some(name) = m["name"].as_str() else { continue };
            let size_bytes = m["size"].as_u64().unwrap_or(0);
            out.push(LocalModelEntry {
                id: name.to_string(),
                provider: "ollama".into(),
                size_mb: size_bytes / (1024 * 1024),
            });
        }
        Some(out)
    };

    let lm_fut = async {
        let resp = client.get(format!("{LM_STUDIO_BASE}/v1/models")).send().await.ok()?;
        let v: Value = resp.json().await.ok()?;
        let mut out = Vec::new();
        for m in v["data"].as_array()? {
            let Some(id) = m["id"].as_str() else { continue };
            out.push(LocalModelEntry {
                id: id.to_string(),
                provider: "lm_studio".into(),
                size_mb: 0,
            });
        }
        Some(out)
    };

    let (ollama, lm) = tokio::join!(ollama_fut, lm_fut);
    let mut models = Vec::new();
    if let Some(mut list) = ollama {
        models.append(&mut list);
    }
    if let Some(mut list) = lm {
        models.append(&mut list);
    }
    models
}

pub async fn proxy_chat_completion(
    known_models: &[LocalModelEntry],
    model: &str,
    mut payload: Value,
) -> (bool, u16, Value, Option<String>) {
    let provider = known_models
        .iter()
        .find(|m| m.id == model)
        .map(|m| m.provider.as_str())
        .unwrap_or("ollama");
    let url = if provider == "lm_studio" {
        format!("{LM_STUDIO_BASE}/v1/chat/completions")
    } else {
        format!("{OLLAMA_BASE}/v1/chat/completions")
    };
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("model".into(), Value::String(model.to_string()));
        obj.insert("stream".into(), Value::Bool(false));
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .unwrap_or_default();
    match client.post(&url).json(&payload).send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            let ok = resp.status().is_success();
            let body: Value = resp.json().await.unwrap_or_else(|_| serde_json::json!({}));
            let err = if ok {
                None
            } else {
                Some(format!("Local {provider} returned HTTP {status}"))
            };
            (ok, status, body, err)
        }
        Err(e) => (false, 502, serde_json::json!({}), Some(format!("Local {provider} unreachable: {e}"))),
    }
}
