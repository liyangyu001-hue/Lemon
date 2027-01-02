use serde::{Deserialize, Serialize};

use crate::types::{ClusterActionType, MachineOs};

pub const PROTOCOL_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelEntry {
    pub id: String,
    pub provider: String, // "ollama" | "lm_studio"
    #[serde(default)]
    pub size_mb: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum GuiAction {
    /// Coordinates normalized in 0..=1000 relative to screen width/height.
    Click {
        x: u32,
        y: u32,
        #[serde(default = "default_left_btn")]
        button: String, // "left" | "right" | "middle"
        #[serde(default)]
        double: bool,
    },
    Move {
        x: u32,
        y: u32,
    },
    TypeText {
        text: String,
    },
    KeyPress {
        keys: Vec<String>,
    },
    Scroll {
        #[serde(default)]
        dx: i32,
        #[serde(default)]
        dy: i32,
    },
    Wait {
        #[serde(default = "default_wait_ms")]
        ms: u64,
    },
    Done {
        #[serde(default)]
        summary: String,
    },
}

fn default_left_btn() -> String {
    "left".to_string()
}

fn default_wait_ms() -> u64 {
    500
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum WorkerFrame {
    Hello {
        protocol_version: u32,
        #[serde(default)]
        device_id: String,
        name: String,
        hostname: String,
        lan_ip: String,
        os: MachineOs,
        cpu_cores: u32,
        ram_gb: u32,
        gpu_name: String,
        vram_gb: u32,
        slots: u32,
        tags: Vec<String>,
        app_version: String,
        #[serde(default)]
        local_models: Vec<LocalModelEntry>,
        #[serde(default)]
        screen_enabled: bool,
        #[serde(default)]
        gui_control_enabled: bool,
    },
    Heartbeat {
        cpu_load_pct: f32,
        ram_load_pct: f32,
        #[serde(default)]
        gpu_load_pct: Option<f32>,
        #[serde(default)]
        app_version: String,
        #[serde(default)]
        active_tasks: u32,
        #[serde(default)]
        local_models: Vec<LocalModelEntry>,
        #[serde(default)]
        screen_enabled: bool,
        #[serde(default)]
        gui_control_enabled: bool,
        #[serde(default)]
        health_alerts: Vec<String>,
    },
    TaskAck {
        job_id: String,
        subtask_id: String,
    },
    TaskLog {
        job_id: String,
        subtask_id: String,
        line: String,
        stream: String,
    },
    TaskResult {
        job_id: String,
        subtask_id: String,
        ok: bool,
        output: String,
        duration_ms: u64,
    },
    LlmProxyResponse {
        request_id: String,
        ok: bool,
        status: u16,
        body: serde_json::Value,
        #[serde(default)]
        error: Option<String>,
    },
    ScreenCaptureResponse {
        request_id: String,
        ok: bool,
        #[serde(default)]
        mime: String,
        #[serde(default)]
        data_b64: String,
        #[serde(default)]
        width: u32,
        #[serde(default)]
        height: u32,
        #[serde(default)]
        error: Option<String>,
    },
    GuiActionResult {
        request_id: String,
        ok: bool,
        message: String,
        #[serde(default)]
        after_screenshot_b64: Option<String>,
        #[serde(default)]
        width: u32,
        #[serde(default)]
        height: u32,
    },
    Pong {
        seq: u64,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum MasterFrame {
    Welcome {
        protocol_version: u32,
        machine_id: String,
        master_device_id: String,
        master_version: String,
        heartbeat_interval_secs: u64,
    },
    TaskDispatch {
        job_id: String,
        subtask_id: String,
        slot_id: String,
        title: String,
        instruction: String,
        #[serde(default)]
        action_type: ClusterActionType,
    },
    TaskCancel {
        job_id: String,
        subtask_id: String,
        reason: String,
    },
    LlmProxyRequest {
        request_id: String,
        model: String,
        payload: serde_json::Value,
    },
    ScreenCaptureRequest {
        request_id: String,
        max_width: u32,
        quality: u8,
    },
    GuiActionExecute {
        request_id: String,
        action: GuiAction,
        #[serde(default)]
        dry_run: bool,
    },
    /// Honored ONLY by the Host PC's embedded local worker when allow_master_policy_toggle == true.
    UpdateLocalPolicy {
        screen_enabled: bool,
        gui_control_enabled: bool,
    },
    Ping {
        seq: u64,
    },
    Revoked {
        reason: String,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ws_frame_serde_roundtrip() {
        let hello = WorkerFrame::Hello {
            protocol_version: PROTOCOL_VERSION,
            device_id: "LMN-1111-2222-3333-4444".to_string(),
            name: "Studio-PC".to_string(),
            hostname: "STUDIO".to_string(),
            lan_ip: "192.168.31.216".to_string(),
            os: MachineOs::Windows,
            cpu_cores: 16,
            ram_gb: 64,
            gpu_name: "RTX 3090".to_string(),
            vram_gb: 24,
            slots: 4,
            tags: vec!["windows".to_string(), "gpu".to_string()],
            app_version: "0.3.0".to_string(),
            local_models: vec![LocalModelEntry {
                id: "qwen2.5:7b".to_string(),
                provider: "ollama".to_string(),
                size_mb: 4700,
            }],
            screen_enabled: false,
            gui_control_enabled: false,
        };
        let json = serde_json::to_string(&hello).unwrap();
        assert!(json.contains("\"type\":\"hello\""));
        let decoded: WorkerFrame = serde_json::from_str(&json).unwrap();
        match decoded {
            WorkerFrame::Hello { name, local_models, .. } => {
                assert_eq!(name, "Studio-PC");
                assert_eq!(local_models.len(), 1);
                assert_eq!(local_models[0].id, "qwen2.5:7b");
            }
            _ => panic!("wrong variant"),
        }

        let gui = MasterFrame::GuiActionExecute {
            request_id: "req_1".to_string(),
            action: GuiAction::Click {
                x: 500,
                y: 250,
                button: "left".to_string(),
                double: false,
            },
            dry_run: true,
        };
        let g_json = serde_json::to_string(&gui).unwrap();
        assert!(g_json.contains("\"type\":\"gui_action_execute\""));
        assert!(g_json.contains("\"kind\":\"click\""));
        let g_back: MasterFrame = serde_json::from_str(&g_json).unwrap();
        match g_back {
            MasterFrame::GuiActionExecute { dry_run, action, .. } => {
                assert!(dry_run);
                assert!(matches!(action, GuiAction::Click { x: 500, y: 250, .. }));
            }
            _ => panic!("wrong variant"),
        }
    }
}
