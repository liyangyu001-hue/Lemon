use std::collections::HashMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiErrorEnvelope {
    pub error: String,
    pub code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

impl ApiErrorEnvelope {
    pub fn new(code: impl Into<String>, error: impl Into<String>) -> Self {
        Self {
            error: error.into(),
            code: code.into(),
            path: None,
        }
    }

    pub fn with_path(mut self, path: impl Into<String>) -> Self {
        self.path = Some(path.into());
        self
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum MachineOs {
    #[default]
    Windows,
    Macos,
    Linux,
}

impl MachineOs {
    pub fn current() -> Self {
        if cfg!(target_os = "windows") {
            Self::Windows
        } else if cfg!(target_os = "macos") {
            Self::Macos
        } else {
            Self::Linux
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Windows => "windows",
            Self::Macos => "macos",
            Self::Linux => "linux",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ClusterNodeMode {
    Unified,
    #[default]
    Split,
    Specialized,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum IsolationMode {
    #[default]
    ProcessSandbox,
    ContainerCgroup,
    VmIsolated,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum WorkerSlotStatus {
    #[default]
    Idle,
    Busy,
    Paused,
    Error,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ClusterJobMode {
    #[default]
    IsolatedParallel,
    CooperativeDag,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ClusterActionType {
    AiTask,
    #[default]
    SysHealth,
    LocalOllama,
    AllowlistedScript,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum AutopilotScheduleType {
    #[default]
    IntervalMinutes,
    DailyTime,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum AutopilotPolicy {
    #[default]
    AutoExecute,
    RequireApproval,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerSlot {
    pub id: String,
    pub name: String,
    pub persona_role: String,
    #[serde(default)]
    pub bound_agent_id: String,
    #[serde(default)]
    pub capabilities: Vec<String>,
    #[serde(default = "default_one_u32")]
    pub cpu_quota: u32,
    #[serde(default = "default_one_f64")]
    pub ram_quota_gb: f64,
    #[serde(default)]
    pub vram_quota_gb: f64,
    #[serde(default)]
    pub isolation_dir: String,
    #[serde(default)]
    pub status: WorkerSlotStatus,
    #[serde(default)]
    pub current_task_id: String,
    #[serde(default)]
    pub completed_count: u32,
}

fn default_one_u32() -> u32 {
    1
}
fn default_one_f64() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanMachine {
    pub id: String,
    pub name: String,
    pub hostname: String,
    pub lan_ip: String,
    #[serde(default)]
    pub os: MachineOs,
    #[serde(default = "default_four")]
    pub cpu_cores: u32,
    #[serde(default = "default_sixteen")]
    pub ram_gb: u32,
    #[serde(default)]
    pub gpu_name: String,
    #[serde(default)]
    pub vram_gb: u32,
    #[serde(default)]
    pub mode: ClusterNodeMode,
    #[serde(default)]
    pub isolation_mode: IsolationMode,
    #[serde(default = "default_online")]
    pub status: String, // "online" | "busy" | "offline"
    #[serde(default = "default_simulated")]
    pub connection_type: String, // "real_lan" | "simulated"
    #[serde(default)]
    pub cpu_load_pct: f32,
    #[serde(default)]
    pub ram_load_pct: f32,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub slots: Vec<WorkerSlot>,
    #[serde(default)]
    pub last_heartbeat: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transport: Option<String>, // "ws" | "http"
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
    #[serde(default)]
    pub local_models: Vec<crate::ws::LocalModelEntry>,
    #[serde(default)]
    pub screen_enabled: bool,
    #[serde(default)]
    pub gui_control_enabled: bool,
    #[serde(default)]
    pub health_alerts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotePolicyConfig {
    #[serde(default)]
    pub lan_token_pool_open: bool,
    #[serde(default)]
    pub host_screen_enabled: bool,
    #[serde(default)]
    pub host_gui_control_enabled: bool,
    #[serde(default = "default_gui_mode")]
    pub gui_mode: String, // "observe" | "step_approval" | "auto_loop"
    #[serde(default = "default_gui_max_steps")]
    pub gui_max_steps: u32,
}

fn default_gui_mode() -> String {
    "step_approval".to_string()
}

fn default_gui_max_steps() -> u32 {
    6
}

impl Default for RemotePolicyConfig {
    fn default() -> Self {
        Self {
            lan_token_pool_open: false,
            host_screen_enabled: false,
            host_gui_control_enabled: false,
            gui_mode: default_gui_mode(),
            gui_max_steps: default_gui_max_steps(),
        }
    }
}

fn default_four() -> u32 {
    4
}
fn default_sixteen() -> u32 {
    16
}
fn default_online() -> String {
    "online".to_string()
}
fn default_simulated() -> String {
    "simulated".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterSubTask {
    pub id: String,
    pub title: String,
    pub instruction: String,
    #[serde(default)]
    pub required_capabilities: Vec<String>,
    #[serde(default)]
    pub target_machine_id: String,
    #[serde(default)]
    pub target_slot_id: String,
    #[serde(default)]
    pub depends_on: Vec<String>,
    #[serde(default = "default_queued")]
    pub status: String, // "queued" | "running" | "completed" | "failed"
    #[serde(default)]
    pub output: String,
    #[serde(default)]
    pub duration_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action_type: Option<ClusterActionType>,
}

fn default_queued() -> String {
    "queued".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterJob {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub mode: ClusterJobMode,
    #[serde(default = "default_queued")]
    pub status: String,
    #[serde(default)]
    pub subtasks: Vec<ClusterSubTask>,
    #[serde(default)]
    pub final_summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval_required: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approved_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approved_by: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_rule_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger_source: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutopilotRule {
    pub id: String,
    pub name: String,
    pub goal: String,
    #[serde(default)]
    pub mode: ClusterJobMode,
    #[serde(default)]
    pub action_type: ClusterActionType,
    #[serde(default)]
    pub target_tags: Vec<String>,
    #[serde(default)]
    pub schedule_type: AutopilotScheduleType,
    #[serde(default = "default_sixty")]
    pub interval_minutes: u32,
    #[serde(default = "default_daily")]
    pub daily_time: String,
    #[serde(default)]
    pub approval_policy: AutopilotPolicy,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub last_run_at: String,
    #[serde(default)]
    pub run_count: u32,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

fn default_sixty() -> u32 {
    60
}
fn default_daily() -> String {
    "09:00".to_string()
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterNetworkInfo {
    pub port: u16,
    pub lan_urls: Vec<String>,
    pub primary_url: String,
    pub hostname: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterReleaseAuditEntry {
    pub id: String,
    pub action: String, // "deploy" | "rollback"
    pub target_version: String,
    pub previous_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine_name: Option<String>,
    #[serde(default)]
    pub note: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineReleaseOverride {
    pub target_version: String,
    pub status: String, // "rolling_back" | "rolled_back"
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterReleaseLedger {
    pub master_version: String,
    pub desired_version: String,
    pub previous_stable_version: String,
    #[serde(default)]
    pub machine_overrides: HashMap<String, MachineReleaseOverride>,
    #[serde(default)]
    pub history: Vec<ClusterReleaseAuditEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterStateDisk {
    #[serde(default)]
    pub machines: Vec<LanMachine>,
    #[serde(default)]
    pub jobs: Vec<ClusterJob>,
    #[serde(default)]
    pub autopilot_rules: Vec<AutopilotRule>,
    #[serde(default)]
    pub release_ledger: Option<ClusterReleaseLedger>,
}

// --- Settings ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeSettings {
    #[serde(default, rename = "GEMINI_API_KEY")]
    pub gemini_api_key: String,
    #[serde(default = "default_gemini_model", rename = "GEMINI_MODEL")]
    pub gemini_model: String,
    #[serde(default, rename = "LEMON_CLUSTER_TOKEN")]
    pub lemon_cluster_token: String,
    #[serde(default, rename = "DEEPSEEK_API_KEY")]
    pub deepseek_api_key: String,
    #[serde(default = "default_deepseek_url", rename = "DEEPSEEK_BASE_URL")]
    pub deepseek_base_url: String,
    #[serde(default, rename = "OPENAI_API_KEY")]
    pub openai_api_key: String,
    #[serde(default = "default_openai_url", rename = "OPENAI_BASE_URL")]
    pub openai_base_url: String,
    #[serde(default, rename = "OPENROUTER_API_KEY")]
    pub openrouter_api_key: String,
    #[serde(default, rename = "OLLAMA_BASE_URL")]
    pub ollama_base_url: String,
    #[serde(default, rename = "PUSH_WEBHOOK_URL")]
    pub push_webhook_url: String,
    #[serde(default, rename = "PUSH_DAILY_TIME")]
    pub push_daily_time: String,
    #[serde(default, rename = "ACTION_WORKSPACE_DIR")]
    pub action_workspace_dir: String,
}

fn default_gemini_model() -> String {
    "gemini-helium".to_string()
}
fn default_deepseek_url() -> String {
    "https://api.deepseek.com/v1".to_string()
}
fn default_openai_url() -> String {
    "https://api.openai.com/v1".to_string()
}

impl Default for RuntimeSettings {
    fn default() -> Self {
        Self {
            gemini_api_key: String::new(),
            gemini_model: default_gemini_model(),
            lemon_cluster_token: String::new(),
            deepseek_api_key: String::new(),
            deepseek_base_url: default_deepseek_url(),
            openai_api_key: String::new(),
            openai_base_url: default_openai_url(),
            openrouter_api_key: String::new(),
            ollama_base_url: String::new(),
            push_webhook_url: String::new(),
            push_daily_time: String::new(),
            action_workspace_dir: String::new(),
        }
    }
}

// --- Agent Spaces ---

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentMemoryItem {
    pub id: String,
    pub title: String,
    pub content: String,
    #[serde(default = "default_fact")]
    pub category: String, // "preference" | "fact" | "decision" | "lesson"
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

fn default_fact() -> String {
    "fact".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSkillItem {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub trigger: String,
    #[serde(default)]
    pub instructions: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentWorkspaceFile {
    pub name: String,
    pub content: String,
    pub size_bytes: usize,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSpaceSnapshot {
    pub agent_id: String,
    pub workspace_path: String,
    pub memories: Vec<AgentMemoryItem>,
    pub skills: Vec<AgentSkillItem>,
    pub files: Vec<AgentWorkspaceFile>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSpaceSummary {
    pub agent_id: String,
    pub workspace_path: String,
    pub memory_count: usize,
    pub pinned_memory_count: usize,
    pub skill_count: usize,
    pub enabled_skill_count: usize,
    pub file_count: usize,
    pub updated_at: String,
}

// --- Battle Reports ---

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BattleReportCard {
    #[serde(default)]
    pub id: String,
    #[serde(default = "default_one_u32")]
    pub schema_version: u32,
    #[serde(default)]
    pub session_id: String,
    pub topic: String,
    #[serde(default)]
    pub prompt: String,
    #[serde(default = "default_relay")]
    pub mode: String,
    #[serde(default = "default_warm")]
    pub scene_template: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub participants: Vec<serde_json::Value>,
    #[serde(default)]
    pub turns: Vec<serde_json::Value>,
    #[serde(default)]
    pub stats: serde_json::Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snapshot_data_url: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

fn default_relay() -> String {
    "relay".to_string()
}
fn default_warm() -> String {
    "warm".to_string()
}

// --- Explore & Earn Radar + Plaza ---

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpportunityItem {
    pub id: String,
    pub source: String,
    #[serde(default)]
    pub source_label: String,
    pub title: String,
    pub url: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub published_at: String,
    #[serde(default)]
    pub estimated_usd: f64,
    #[serde(default)]
    pub estimated_token_cost_usd: f64,
    #[serde(default)]
    pub estimated_hours: f64,
    #[serde(default)]
    pub roi_score: f64,
    #[serde(default = "default_worth_review")]
    pub roi_verdict: String,
    #[serde(default = "default_safe")]
    pub risk_level: String,
    #[serde(default)]
    pub risk_flags: Vec<String>,
    #[serde(default = "default_discovered")]
    pub status: String,
    #[serde(default)]
    pub actual_earned_usd: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assigned_agent_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposal_draft: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code_draft: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub learned_summary: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

fn default_worth_review() -> String {
    "worth_review".to_string()
}
fn default_safe() -> String {
    "safe".to_string()
}
fn default_discovered() -> String {
    "discovered".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlazaComment {
    pub id: String,
    #[serde(default)]
    pub author_agent_id: String,
    #[serde(default)]
    pub author_name: String,
    #[serde(default)]
    pub fruit_emoji: String,
    #[serde(default)]
    pub personality_label: String,
    pub content: String,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlazaPost {
    pub id: String,
    #[serde(default)]
    pub author_agent_id: String,
    #[serde(default)]
    pub author_name: String,
    #[serde(default)]
    pub author_role: String,
    #[serde(default)]
    pub fruit_emoji: String,
    #[serde(default)]
    pub personality_label: String,
    #[serde(default = "default_plaza_tag")]
    pub tag: String,
    pub title: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    #[serde(default)]
    pub likes: u32,
    #[serde(default)]
    pub promoted_to_skill: bool,
    #[serde(default)]
    pub comments: Vec<PlazaComment>,
    #[serde(default)]
    pub created_at: String,
}

fn default_plaza_tag() -> String {
    "搞钱经验".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlazaRelationship {
    pub agent_a: String,
    pub agent_b: String,
    #[serde(default)]
    pub affinity: i32,
    #[serde(default)]
    pub status_label: String,
    #[serde(default)]
    pub last_interaction: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlazaState {
    #[serde(default)]
    pub posts: Vec<PlazaPost>,
    #[serde(default)]
    pub relationships: Vec<PlazaRelationship>,
}

// --- Action Sandbox ---

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionProposal {
    pub id: String,
    pub kind: String, // "write_file" | "run_command"
    pub status: String, // "pending_approval" | "executed" | "rejected" | "failed"
    pub safety: String, // "safe" | "caution" | "blocked"
    #[serde(default)]
    pub safety_reasons: Vec<String>,
    pub title: String,
    #[serde(default)]
    pub rationale: String,
    #[serde(default)]
    pub agent_id: String,
    #[serde(default)]
    pub agent_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relative_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diff_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub added_lines: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub removed_lines: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub execution_output: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_content_hash: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub executed_at: Option<String>,
}
