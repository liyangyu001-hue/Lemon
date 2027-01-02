use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;

use lemon_protocol::identity::DeviceIdentity;
use lemon_protocol::mdns::DiscoveredPeer;
use lemon_protocol::types::{ClusterNetworkInfo, ClusterStateDisk, RemotePolicyConfig, RuntimeSettings};
use lemon_protocol::ws::{MasterFrame, WorkerFrame};
use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, mpsc, oneshot, watch, RwLock};

use crate::db::Database;

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

pub type WorkerTx = mpsc::UnboundedSender<MasterFrame>;

#[derive(Debug, Clone)]
pub struct ConnectedWsWorker {
    pub machine_id: String,
    pub device_id: Option<String>,
    pub tx: WorkerTx,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DesktopWorkerStatus {
    pub connected: bool,
    pub gpu_name: String,
    pub slot_count: u32,
    pub last_error: String,
}

pub struct AppState {
    pub db: Arc<Database>,
    pub identity: DeviceIdentity,
    pub live_ws_workers: RwLock<HashMap<String, ConnectedWsWorker>>,
    pub discovered_peers: RwLock<Vec<DiscoveredPeer>>,
    pub mdns_active: AtomicBool,
    pub desktop_bridge_secret: String,
    pub desktop_worker_status: RwLock<DesktopWorkerStatus>,
    pub http_client: reqwest::Client,
    pub data_dir: PathBuf,
    pub dist_dir: Option<PathBuf>,
    pub port: u16,
    pub started_at: Instant,
    pub cluster_lock: RwLock<()>,
    pub legacy_token_env: Option<String>,
    pub pending_http_tasks: RwLock<HashMap<String, Vec<MasterFrame>>>,
    pub pending_llm_calls: RwLock<HashMap<String, oneshot::Sender<WorkerFrame>>>,
    pub pending_screen_calls: RwLock<HashMap<String, oneshot::Sender<WorkerFrame>>>,
    pub pending_gui_calls: RwLock<HashMap<String, oneshot::Sender<WorkerFrame>>>,
    pub harness_events: RwLock<HashMap<String, broadcast::Sender<serde_json::Value>>>,
    pub harness_approvals: RwLock<HashMap<String, oneshot::Sender<Result<(), String>>>>,
    pub harness_cancels: RwLock<HashMap<String, watch::Sender<bool>>>,
}

impl AppState {
    pub fn new(
        db: Arc<Database>,
        identity: DeviceIdentity,
        data_dir: PathBuf,
        dist_dir: Option<PathBuf>,
        port: u16,
        desktop_bridge_secret: String,
    ) -> Self {
        let http_client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(90))
            .user_agent("Lemon-Studio/0.3.0")
            .build()
            .unwrap_or_default();
        let legacy_token_env = std::env::var("LEMON_CLUSTER_TOKEN")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        Self {
            db,
            identity,
            live_ws_workers: RwLock::new(HashMap::new()),
            discovered_peers: RwLock::new(Vec::new()),
            mdns_active: AtomicBool::new(false),
            desktop_bridge_secret,
            desktop_worker_status: RwLock::new(DesktopWorkerStatus::default()),
            http_client,
            data_dir,
            dist_dir,
            port,
            started_at: Instant::now(),
            cluster_lock: RwLock::new(()),
            legacy_token_env,
            pending_http_tasks: RwLock::new(HashMap::new()),
            pending_llm_calls: RwLock::new(HashMap::new()),
            pending_screen_calls: RwLock::new(HashMap::new()),
            pending_gui_calls: RwLock::new(HashMap::new()),
            harness_events: RwLock::new(HashMap::new()),
            harness_approvals: RwLock::new(HashMap::new()),
            harness_cancels: RwLock::new(HashMap::new()),
        }
    }

    pub fn load_settings(&self) -> RuntimeSettings {
        self.db.kv_get::<RuntimeSettings>("settings").unwrap_or_default()
    }

    pub fn load_remote_policy(&self) -> RemotePolicyConfig {
        self.db.kv_get::<RemotePolicyConfig>("remote_policy").unwrap_or_default()
    }

    pub fn save_remote_policy(&self, policy: &RemotePolicyConfig) -> Result<(), String> {
        self.db.kv_set("remote_policy", policy)
    }

    pub fn pick_setting(&self, getter: impl Fn(&RuntimeSettings) -> &str, env_key: &str, default_val: &str) -> String {
        let s = self.load_settings();
        let from_db = getter(&s).trim();
        if !from_db.is_empty() {
            return from_db.to_string();
        }
        if let Ok(env_val) = std::env::var(env_key) {
            let trimmed = env_val.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        default_val.to_string()
    }

    pub fn effective_cluster_token(&self) -> String {
        let tok = self.pick_setting(|s| &s.lemon_cluster_token, "LEMON_CLUSTER_TOKEN", "");
        if !tok.is_empty() {
            tok
        } else {
            if let Some(generated) = self.db.kv_get::<String>("generated_cluster_token") {
                return generated;
            }
            let generated = format!("LMN-{}", &uuid::Uuid::new_v4().simple().to_string()[..12].to_uppercase());
            let _ = self.db.kv_set("generated_cluster_token", &generated);
            generated
        }
    }

    pub fn verify_legacy_token(&self, provided: &str) -> bool {
        let clean = provided.trim();
        if clean.is_empty() {
            return false;
        }
        let expected = self.effective_cluster_token();
        lemon_protocol::identity::constant_time_eq(clean, &expected)
    }

    pub fn network_info(&self) -> ClusterNetworkInfo {
        let hostname = sysinfo::System::host_name().unwrap_or_else(|| "Lemon-Host".to_string());
        let mut lan_urls = Vec::new();
        if let Ok(ifaces) = local_ip_address::list_afinet_netifas() {
            for (_name, ip) in ifaces {
                if let std::net::IpAddr::V4(v4) = ip {
                    if !v4.is_loopback() && !v4.is_link_local() && !v4.is_unspecified() {
                        let url = format!("http://{}:{}", v4, self.port);
                        if !lan_urls.contains(&url) {
                            lan_urls.push(url);
                        }
                    }
                }
            }
        }
        lan_urls.sort_by_key(|u| {
            if u.contains("192.168.") {
                0
            } else if u.contains("10.") {
                1
            } else {
                2
            }
        });
        let primary_url = lan_urls
            .first()
            .cloned()
            .unwrap_or_else(|| format!("http://127.0.0.1:{}", self.port));
        ClusterNetworkInfo {
            port: self.port,
            lan_urls,
            primary_url,
            hostname,
        }
    }

    pub async fn online_device_ids(&self) -> HashSet<String> {
        let workers = self.live_ws_workers.read().await;
        workers
            .values()
            .filter_map(|w| w.device_id.clone())
            .collect()
    }

    pub fn mdns_enabled(&self) -> bool {
        self.mdns_active.load(Ordering::Relaxed)
    }

    pub fn load_cluster_state(&self) -> ClusterStateDisk {
        self.db
            .kv_get::<ClusterStateDisk>("cluster_state")
            .unwrap_or_else(|| ClusterStateDisk {
                machines: Vec::new(),
                jobs: Vec::new(),
                autopilot_rules: Vec::new(),
                release_ledger: None,
            })
    }

    pub fn save_cluster_state(&self, st: &ClusterStateDisk) -> Result<(), String> {
        self.db.kv_set("cluster_state", st)
    }

    pub fn action_workspace_root(&self) -> PathBuf {
        let custom = self.pick_setting(|s| &s.action_workspace_dir, "ACTION_WORKSPACE_DIR", "");
        let p = if !custom.is_empty() {
            PathBuf::from(custom)
        } else {
            self.data_dir.join("workbench")
        };
        let _ = std::fs::create_dir_all(&p);
        p
    }
}
