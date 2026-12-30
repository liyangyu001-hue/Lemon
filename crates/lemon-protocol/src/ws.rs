use serde::{Deserialize, Serialize};

use crate::types::{ClusterActionType, MachineOs};

pub const PROTOCOL_VERSION: u32 = 1;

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
            app_version: "0.2.0".to_string(),
        };
        let json = serde_json::to_string(&hello).unwrap();
        assert!(json.contains("\"type\":\"hello\""));
        let decoded: WorkerFrame = serde_json::from_str(&json).unwrap();
        match decoded {
            WorkerFrame::Hello { name, slots, .. } => {
                assert_eq!(name, "Studio-PC");
                assert_eq!(slots, 4);
            }
            _ => panic!("wrong variant"),
        }

        let dispatch = MasterFrame::TaskDispatch {
            job_id: "job_1".to_string(),
            subtask_id: "sub_1".to_string(),
            slot_id: "slot_1".to_string(),
            title: "Health".to_string(),
            instruction: "Check CPU".to_string(),
            action_type: ClusterActionType::SysHealth,
        };
        let d_json = serde_json::to_string(&dispatch).unwrap();
        assert!(d_json.contains("\"type\":\"task_dispatch\""));
        let d_back: MasterFrame = serde_json::from_str(&d_json).unwrap();
        match d_back {
            MasterFrame::TaskDispatch { job_id, .. } => assert_eq!(job_id, "job_1"),
            _ => panic!("wrong variant"),
        }
    }
}
