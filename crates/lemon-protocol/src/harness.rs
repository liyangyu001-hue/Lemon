use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const AUTONOMY_L0_SUPERVISED: &str = "l0_supervised";
pub const AUTONOMY_L1_WORKSPACE: &str = "l1_workspace";
pub const AUTONOMY_L2_OBSERVE: &str = "l2_observe";

pub const DEFAULT_MAX_STEPS: u32 = 8;
pub const MIN_MAX_STEPS: u32 = 1;
pub const MAX_MAX_STEPS: u32 = 16;

fn default_manual_trigger() -> String {
    "manual".to_string()
}

fn default_l1_workspace() -> String {
    AUTONOMY_L1_WORKSPACE.to_string()
}

fn default_queued() -> String {
    "queued".to_string()
}

fn default_max_steps() -> u32 {
    DEFAULT_MAX_STEPS
}

fn default_true() -> bool {
    true
}

fn default_interval_trigger() -> String {
    "interval_minutes".to_string()
}

fn default_interval_minutes() -> u32 {
    120
}

fn default_daily_time() -> String {
    "09:00".to_string()
}

/// Normalizes an autonomy level string into one of the three supported modes.
pub fn normalize_autonomy_level(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "l0" | "l0_supervised" | "supervised" | "ask" => AUTONOMY_L0_SUPERVISED,
        "l2" | "l2_observe" | "observe" | "readonly" | "read_only" => AUTONOMY_L2_OBSERVE,
        _ => AUTONOMY_L1_WORKSPACE,
    }
}

/// Clamps requested max steps into `1..=16`, defaulting to `8`.
pub fn clamp_max_steps(requested: Option<u32>) -> u32 {
    requested
        .unwrap_or(DEFAULT_MAX_STEPS)
        .clamp(MIN_MAX_STEPS, MAX_MAX_STEPS)
}

/// Details shown in the inline approval gate card when a run is paused.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PendingApproval {
    pub step_index: u32,
    pub tool_name: String,
    pub reason: String,
    pub args_preview: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diff_text: Option<String>,
}

/// Persisted state of one multi-step autonomous agent harness run.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunRecord {
    pub id: String,
    pub agent_id: String,
    pub agent_name: String,
    #[serde(default)]
    pub agent_role: String,
    pub goal: String,
    #[serde(default = "default_manual_trigger")]
    pub trigger: String,
    #[serde(default = "default_l1_workspace")]
    pub autonomy_level: String,
    #[serde(default = "default_queued")]
    pub status: String,
    #[serde(default)]
    pub current_step: u32,
    #[serde(default = "default_max_steps")]
    pub max_steps: u32,
    #[serde(default)]
    pub tool_calls_count: u32,
    #[serde(default)]
    pub verified: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub critic_score: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub critic_note: Option<String>,
    #[serde(default)]
    pub final_summary: String,
    #[serde(default)]
    pub artifacts: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending_approval: Option<PendingApproval>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub used_provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub used_model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<String>,
}

/// Persisted single step in an agent harness execution trace.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunStep {
    pub id: String,
    pub run_id: String,
    pub step_index: u32,
    pub kind: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub args_json: Option<String>,
    #[serde(default)]
    pub output: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diff_text: Option<String>,
    #[serde(default = "default_true")]
    pub ok: bool,
    #[serde(default)]
    pub duration_ms: u64,
    pub created_at: String,
}

/// Standing order defining a recurring autonomous responsibility for an agent.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StandingOrder {
    pub id: String,
    pub agent_id: String,
    pub agent_name: String,
    #[serde(default)]
    pub agent_role: String,
    pub title: String,
    pub objective: String,
    #[serde(default = "default_interval_trigger")]
    pub trigger_kind: String,
    #[serde(default = "default_interval_minutes")]
    pub interval_minutes: u32,
    #[serde(default = "default_daily_time")]
    pub daily_time: String,
    #[serde(default = "default_l1_workspace")]
    pub autonomy_level: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub prefer_local_llm: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_run_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_decision: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_run_id: Option<String>,
    #[serde(default)]
    pub run_count: u32,
    pub created_at: String,
    pub updated_at: String,
}

/// Structured tool invocation extracted from a model decision.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HarnessToolCall {
    pub tool_name: String,
    #[serde(default)]
    pub args: Value,
}

/// Parsed single-turn decision emitted by the ReAct harness LLM.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "action")]
pub enum HarnessStepDecision {
    #[serde(rename = "tool")]
    Tool {
        #[serde(default)]
        thought: String,
        #[serde(rename = "toolName")]
        tool_name: String,
        #[serde(default)]
        args: Value,
    },
    #[serde(rename = "done")]
    Done {
        #[serde(default)]
        thought: String,
        #[serde(default)]
        summary: String,
        #[serde(default)]
        artifacts: Vec<String>,
    },
}

impl HarnessStepDecision {
    /// Resiliently parses a JSON object returned by diverse LLM providers.
    pub fn from_json(value: &Value) -> Result<Self, String> {
        let obj = value
            .as_object()
            .ok_or_else(|| "decision must be a JSON object".to_string())?;
        let action = obj
            .get("action")
            .and_then(Value::as_str)
            .map(|s| s.trim().to_ascii_lowercase())
            .unwrap_or_default();
        let thought = obj
            .get("thought")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();

        match action.as_str() {
            "tool" | "tool_call" | "call_tool" | "call" => {
                let tool_name = obj
                    .get("toolName")
                    .or_else(|| obj.get("tool_name"))
                    .or_else(|| obj.get("tool"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "tool action missing non-empty toolName".to_string())?
                    .to_string();
                let args = obj
                    .get("args")
                    .or_else(|| obj.get("arguments"))
                    .cloned()
                    .unwrap_or_else(|| Value::Object(Default::default()));
                Ok(Self::Tool {
                    thought,
                    tool_name,
                    args,
                })
            }
            "done" | "final" | "finish" | "answer" => {
                let summary = obj
                    .get("summary")
                    .or_else(|| obj.get("finalSummary"))
                    .or_else(|| obj.get("answer"))
                    .or_else(|| obj.get("result"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let artifacts = obj
                    .get("artifacts")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(Value::as_str)
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .map(ToString::to_string)
                            .collect()
                    })
                    .unwrap_or_default();
                Ok(Self::Done {
                    thought,
                    summary,
                    artifacts,
                })
            }
            _ => {
                // Infer tool call if model omitted `action` but supplied `toolName`.
                if let Some(tool_name) = obj
                    .get("toolName")
                    .or_else(|| obj.get("tool_name"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    let args = obj
                        .get("args")
                        .or_else(|| obj.get("arguments"))
                        .cloned()
                        .unwrap_or_else(|| Value::Object(Default::default()));
                    return Ok(Self::Tool {
                        thought,
                        tool_name: tool_name.to_string(),
                        args,
                    });
                }
                if let Some(summary) = obj
                    .get("summary")
                    .or_else(|| obj.get("finalSummary"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    let artifacts = obj
                        .get("artifacts")
                        .and_then(Value::as_array)
                        .map(|arr| {
                            arr.iter()
                                .filter_map(Value::as_str)
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .map(ToString::to_string)
                                .collect()
                        })
                        .unwrap_or_default();
                    return Ok(Self::Done {
                        thought,
                        summary: summary.to_string(),
                        artifacts,
                    });
                }
                Err(format!("unsupported action '{action}'; expected 'tool' or 'done'"))
            }
        }
    }
}

/// Request payload used to launch a new autonomous harness run.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StartRunRequest {
    #[serde(default)]
    pub agent_id: String,
    #[serde(default)]
    pub agent_name: String,
    #[serde(default)]
    pub agent_role: String,
    #[serde(default)]
    pub goal: String,
    #[serde(default = "default_l1_workspace")]
    pub autonomy_level: String,
    #[serde(default)]
    pub max_steps: Option<u32>,
    #[serde(default)]
    pub system_prompt: Option<String>,
    #[serde(default)]
    pub trigger: Option<String>,
    #[serde(default)]
    pub provider_id: Option<String>,
    #[serde(default)]
    pub model_id: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn normalizes_autonomy_levels_and_clamps_steps() {
        assert_eq!(normalize_autonomy_level("l0_supervised"), AUTONOMY_L0_SUPERVISED);
        assert_eq!(normalize_autonomy_level("supervised"), AUTONOMY_L0_SUPERVISED);
        assert_eq!(normalize_autonomy_level("l2_observe"), AUTONOMY_L2_OBSERVE);
        assert_eq!(normalize_autonomy_level("read_only"), AUTONOMY_L2_OBSERVE);
        assert_eq!(normalize_autonomy_level("l1_workspace"), AUTONOMY_L1_WORKSPACE);
        assert_eq!(normalize_autonomy_level("unknown"), AUTONOMY_L1_WORKSPACE);

        assert_eq!(clamp_max_steps(None), 8);
        assert_eq!(clamp_max_steps(Some(0)), 1);
        assert_eq!(clamp_max_steps(Some(12)), 12);
        assert_eq!(clamp_max_steps(Some(99)), 16);
    }

    #[test]
    fn parses_tool_and_done_step_decisions_resiliently() {
        let tool_json = json!({
            "thought": "Inspect workspace files first",
            "action": "tool",
            "toolName": "list_dir",
            "args": { "path": "." }
        });
        assert_eq!(
            HarnessStepDecision::from_json(&tool_json).unwrap(),
            HarnessStepDecision::Tool {
                thought: "Inspect workspace files first".into(),
                tool_name: "list_dir".into(),
                args: json!({ "path": "." }),
            }
        );

        let snake_tool = json!({
            "action": "tool_call",
            "tool_name": "read_file",
            "arguments": { "path": "README.md" }
        });
        assert_eq!(
            HarnessStepDecision::from_json(&snake_tool).unwrap(),
            HarnessStepDecision::Tool {
                thought: "".into(),
                tool_name: "read_file".into(),
                args: json!({ "path": "README.md" }),
            }
        );

        let done_json = json!({
            "thought": "Everything verified",
            "action": "done",
            "summary": "Created overview doc",
            "artifacts": ["OVERVIEW.md", "  "]
        });
        assert_eq!(
            HarnessStepDecision::from_json(&done_json).unwrap(),
            HarnessStepDecision::Done {
                thought: "Everything verified".into(),
                summary: "Created overview doc".into(),
                artifacts: vec!["OVERVIEW.md".into()],
            }
        );

        let bad_json = json!({ "action": "unknown" });
        assert!(HarnessStepDecision::from_json(&bad_json).is_err());
    }

    #[test]
    fn serializes_agent_run_record_in_camel_case() {
        let rec = AgentRunRecord {
            id: "run_1".into(),
            agent_id: "agent_chief".into(),
            agent_name: "Lemon".into(),
            agent_role: "CEO".into(),
            goal: "Build overview".into(),
            trigger: "manual".into(),
            autonomy_level: AUTONOMY_L1_WORKSPACE.into(),
            status: "waiting_approval".into(),
            current_step: 2,
            max_steps: 8,
            tool_calls_count: 1,
            verified: false,
            critic_score: Some(88),
            critic_note: Some("Looks solid".into()),
            final_summary: String::new(),
            artifacts: vec!["OVERVIEW.md".into()],
            pending_approval: Some(PendingApproval {
                step_index: 2,
                tool_name: "write_file".into(),
                reason: "L0 supervised gate".into(),
                args_preview: "path=OVERVIEW.md".into(),
                diff_text: Some("+hello".into()),
            }),
            used_provider: Some("DeepSeek".into()),
            used_model: Some("deepseek-chat".into()),
            error: None,
            created_at: "2027-01-02T00:00:00Z".into(),
            updated_at: "2027-01-02T00:00:05Z".into(),
            finished_at: None,
        };
        let val = serde_json::to_value(&rec).unwrap();
        assert_eq!(val["agentId"], "agent_chief");
        assert_eq!(val["autonomyLevel"], "l1_workspace");
        assert_eq!(val["toolCallsCount"], 1);
        assert_eq!(val["criticScore"], 88);
        assert_eq!(val["pendingApproval"]["toolName"], "write_file");
        assert_eq!(val["pendingApproval"]["diffText"], "+hello");
        assert!(val.get("error").is_none());
        assert!(val.get("finishedAt").is_none());
    }

    #[test]
    fn standing_order_roundtrips_camel_case() {
        let raw = json!({
            "id": "ord_1",
            "agentId": "agent_cto",
            "agentName": "Blueberry",
            "agentRole": "CTO",
            "title": "Workspace check",
            "objective": "Summarize changes",
            "triggerKind": "daily_time",
            "intervalMinutes": 60,
            "dailyTime": "09:00",
            "autonomyLevel": "l2_observe",
            "enabled": true,
            "preferLocalLlm": true,
            "runCount": 3,
            "createdAt": "2027-01-01T00:00:00Z",
            "updatedAt": "2027-01-02T00:00:00Z"
        });
        let order: StandingOrder = serde_json::from_value(raw).unwrap();
        assert_eq!(order.trigger_kind, "daily_time");
        assert_eq!(order.daily_time, "09:00");
        assert!(order.prefer_local_llm);
        assert_eq!(order.run_count, 3);
        let back = serde_json::to_value(&order).unwrap();
        assert_eq!(back["preferLocalLlm"], true);
        assert_eq!(back["autonomyLevel"], "l2_observe");
    }
}
