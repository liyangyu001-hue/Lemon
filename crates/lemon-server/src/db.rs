use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::Utc;
use lemon_protocol::harness::{AgentRunRecord, AgentRunStep, StandingOrder};
use lemon_protocol::identity::hash_secret_hex;
use lemon_protocol::pairing::PairedDevicePublic;
use lemon_protocol::security::{sanitize_agent_id, sanitize_workspace_file_name};
use lemon_protocol::types::{
    ActionProposal, AgentMemoryItem, AgentSkillItem, AgentSpaceSnapshot, AgentSpaceSummary,
    AgentWorkspaceFile, BattleReportCard, ClusterStateDisk, OpportunityItem, PlazaState,
    RuntimeSettings,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::de::DeserializeOwned;
use serde::Serialize;

pub struct Database {
    conn: Mutex<Connection>,
    pub db_path: PathBuf,
    pub data_dir: PathBuf,
}

impl Database {
    pub fn open(data_dir: &Path) -> Result<Self, String> {
        fs::create_dir_all(data_dir).map_err(|e| format!("create data_dir failed: {e}"))?;
        let db_path = data_dir.join("lemon.db");
        let conn = Connection::open(&db_path).map_err(|e| format!("sqlite open failed: {e}"))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )
        .map_err(|e| format!("sqlite pragma failed: {e}"))?;

        let db = Self {
            conn: Mutex::new(conn),
            db_path,
            data_dir: data_dir.to_path_buf(),
        };
        db.init_schema()?;
        db.migrate_legacy_json_if_needed()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS kv_store (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS paired_devices (
                device_id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                os TEXT NOT NULL,
                gpu_name TEXT NOT NULL DEFAULT '',
                public_key_hex TEXT NOT NULL,
                session_token_hash TEXT NOT NULL,
                paired_at TEXT NOT NULL,
                last_seen TEXT NOT NULL,
                revoked INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS pairing_pins (
                pin_hash TEXT PRIMARY KEY,
                expires_at INTEGER NOT NULL,
                failed_attempts INTEGER NOT NULL DEFAULT 0,
                used INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS agent_memories (
                id TEXT NOT NULL,
                agent_id TEXT NOT NULL,
                title TEXT NOT NULL,
                content TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'fact',
                pinned INTEGER NOT NULL DEFAULT 0,
                tags_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (agent_id, id)
            );
            CREATE VIRTUAL TABLE IF NOT EXISTS agent_memories_fts USING fts5(
                agent_id UNINDEXED,
                memory_id UNINDEXED,
                title,
                content,
                tags
            );
            CREATE TABLE IF NOT EXISTS agent_skills (
                id TEXT NOT NULL,
                agent_id TEXT NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                trigger_text TEXT NOT NULL DEFAULT '',
                instructions TEXT NOT NULL DEFAULT '',
                enabled INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (agent_id, id)
            );
            CREATE TABLE IF NOT EXISTS agent_files (
                agent_id TEXT NOT NULL,
                name TEXT NOT NULL,
                content TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (agent_id, name)
            );
            CREATE TABLE IF NOT EXISTS battle_reports (
                id TEXT PRIMARY KEY,
                topic TEXT NOT NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS agent_runs (
                id TEXT PRIMARY KEY,
                agent_id TEXT NOT NULL,
                status TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_agent_runs_agent_created
                ON agent_runs (agent_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_agent_runs_created
                ON agent_runs (created_at DESC);
            CREATE TABLE IF NOT EXISTS agent_run_steps (
                id TEXT PRIMARY KEY,
                run_id TEXT NOT NULL,
                step_index INTEGER NOT NULL,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_agent_run_steps_run
                ON agent_run_steps (run_id, step_index ASC, created_at ASC);
            CREATE TABLE IF NOT EXISTS standing_orders (
                id TEXT PRIMARY KEY,
                agent_id TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );",
        )
        .map_err(|e| format!("init_schema failed: {e}"))
    }

    pub fn checkpoint(&self) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        }
    }

    fn get_meta(&self, key: &str) -> Option<String> {
        let conn = self.conn.lock().unwrap();
        conn.query_row("SELECT value FROM meta WHERE key = ?1", params![key], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }

    fn set_meta(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn kv_get<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        let raw: String = {
            let conn = self.conn.lock().unwrap();
            conn.query_row("SELECT value FROM kv_store WHERE key = ?1", params![key], |r| r.get(0))
                .optional()
                .ok()
                .flatten()?
        };
        serde_json::from_str(&raw).ok()
    }

    pub fn kv_set<T: Serialize>(&self, key: &str, value: &T) -> Result<(), String> {
        let raw = serde_json::to_string(value).map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO kv_store (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![key, raw, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Zero-loss first-boot import from v1.5.1 JSON files.
    /// Original JSON files are NEVER deleted or modified.
    fn migrate_legacy_json_if_needed(&self) -> Result<(), String> {
        if self.get_meta("migrated_legacy_json_v1").is_some() {
            return Ok(());
        }
        let dir = &self.data_dir;

        // 1. settings.json
        let settings_path = dir.join("settings.json");
        if settings_path.exists() {
            if let Ok(raw) = fs::read_to_string(&settings_path) {
                if let Ok(val) = serde_json::from_str::<RuntimeSettings>(&raw) {
                    let _ = self.kv_set("settings", &val);
                }
            }
        }

        // 2. cluster-state.json
        let cluster_path = dir.join("cluster-state.json");
        if cluster_path.exists() {
            if let Ok(raw) = fs::read_to_string(&cluster_path) {
                if let Ok(val) = serde_json::from_str::<ClusterStateDisk>(&raw) {
                    let _ = self.kv_set("cluster_state", &val);
                } else if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                    // Best-effort lenient import for legacy shapes
                    let _ = self.kv_set("cluster_state_raw_backup", &val);
                }
            }
        }

        // 3. opportunities.json (can be array or { items: [...] })
        let opp_path = dir.join("opportunities.json");
        if opp_path.exists() {
            if let Ok(raw) = fs::read_to_string(&opp_path) {
                if let Ok(items) = serde_json::from_str::<Vec<OpportunityItem>>(&raw) {
                    let _ = self.kv_set("opportunities", &items);
                } else if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                    if let Some(arr) = v.get("items") {
                        if let Ok(items) = serde_json::from_value::<Vec<OpportunityItem>>(arr.clone()) {
                            let _ = self.kv_set("opportunities", &items);
                        }
                    }
                }
            }
        }

        // 4. plaza-state.json
        let plaza_path = dir.join("plaza-state.json");
        if plaza_path.exists() {
            if let Ok(raw) = fs::read_to_string(&plaza_path) {
                if let Ok(val) = serde_json::from_str::<PlazaState>(&raw) {
                    let _ = self.kv_set("plaza_state", &val);
                }
            }
        }

        // 5. action-proposals.json (array or { proposals: [...] })
        let actions_path = dir.join("action-proposals.json");
        if actions_path.exists() {
            if let Ok(raw) = fs::read_to_string(&actions_path) {
                if let Ok(items) = serde_json::from_str::<Vec<ActionProposal>>(&raw) {
                    let _ = self.kv_set("action_proposals", &items);
                } else if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                    if let Some(arr) = v.get("proposals") {
                        if let Ok(items) = serde_json::from_value::<Vec<ActionProposal>>(arr.clone()) {
                            let _ = self.kv_set("action_proposals", &items);
                        }
                    }
                }
            }
        }

        // 6. battle-reports.json (array or { reports: [...] })
        let reports_path = dir.join("battle-reports.json");
        if reports_path.exists() {
            if let Ok(raw) = fs::read_to_string(&reports_path) {
                let list: Vec<BattleReportCard> = serde_json::from_str::<Vec<BattleReportCard>>(&raw)
                    .ok()
                    .or_else(|| {
                        let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
                        serde_json::from_value(v.get("reports")?.clone()).ok()
                    })
                    .unwrap_or_default();
                for rep in list {
                    let _ = self.upsert_battle_report(&rep);
                }
            }
        }

        // 7. agent-workspaces/<agentId>/*
        let ws_root = dir.join("agent-workspaces");
        if ws_root.is_dir() {
            if let Ok(entries) = fs::read_dir(&ws_root) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if !p.is_dir() {
                        continue;
                    }
                    let Some(dir_name) = p.file_name().and_then(|s| s.to_str()) else {
                        continue;
                    };
                    let agent_id = sanitize_agent_id(dir_name);
                    let mem_file = p.join("memories.json");
                    if mem_file.exists() {
                        if let Ok(raw) = fs::read_to_string(&mem_file) {
                            if let Ok(mems) = serde_json::from_str::<Vec<AgentMemoryItem>>(&raw) {
                                for m in mems {
                                    let _ = self.upsert_memory(&agent_id, &m);
                                }
                            }
                        }
                    }
                    let sk_file = p.join("skills.json");
                    if sk_file.exists() {
                        if let Ok(raw) = fs::read_to_string(&sk_file) {
                            if let Ok(skills) = serde_json::from_str::<Vec<AgentSkillItem>>(&raw) {
                                for sk in skills {
                                    let _ = self.upsert_skill(&agent_id, &sk);
                                }
                            }
                        }
                    }
                    let files_dir = p.join("files");
                    if files_dir.is_dir() {
                        if let Ok(fentries) = fs::read_dir(&files_dir) {
                            for fe in fentries.flatten() {
                                let fp = fe.path();
                                if !fp.is_file() {
                                    continue;
                                }
                                let Some(fname) = fp.file_name().and_then(|s| s.to_str()) else {
                                    continue;
                                };
                                let Some(safe_name) = sanitize_workspace_file_name(fname) else {
                                    continue;
                                };
                                if let Ok(content) = fs::read_to_string(&fp) {
                                    let _ = self.upsert_file(&agent_id, &safe_name, &content);
                                }
                            }
                        }
                    }
                }
            }
        }

        self.set_meta("migrated_legacy_json_v1", &Utc::now().to_rfc3339())?;
        Ok(())
    }

    // --- Pairing & Devices ---

    pub fn store_pairing_pin(&self, pin: &str, expires_at_unix: i64) -> Result<(), String> {
        let pin_hash = hash_secret_hex(pin);
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        // Clean old pins and insert new active PIN
        let _ = conn.execute("DELETE FROM pairing_pins WHERE used = 1 OR expires_at < ?1", params![Utc::now().timestamp()]);
        conn.execute(
            "INSERT INTO pairing_pins (pin_hash, expires_at, failed_attempts, used, created_at)
             VALUES (?1, ?2, 0, 0, ?3)
             ON CONFLICT(pin_hash) DO UPDATE SET expires_at = excluded.expires_at, failed_attempts = 0, used = 0, created_at = excluded.created_at",
            params![pin_hash, expires_at_unix, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Consumes a valid 6-digit PIN if unexpired and under max attempts.
    /// Increments failure counter on active PINs when a wrong PIN is attempted.
    pub fn consume_pairing_pin(&self, pin: &str, now_unix: i64, max_attempts: i64) -> Result<(), &'static str> {
        let pin_hash = hash_secret_hex(pin.trim());
        let conn = self.conn.lock().unwrap();
        let row: Option<(i64, i64, i64)> = conn
            .query_row(
                "SELECT expires_at, failed_attempts, used FROM pairing_pins WHERE pin_hash = ?1",
                params![pin_hash],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|_| "pin_expired")?;
        let Some((expires_at, failed, used)) = row else {
            // Bump failure count on all active unexpired pins to thwart brute force
            let _ = conn.execute(
                "UPDATE pairing_pins SET failed_attempts = failed_attempts + 1 WHERE used = 0 AND expires_at >= ?1",
                params![now_unix],
            );
            let _ = conn.execute(
                "UPDATE pairing_pins SET used = 1 WHERE failed_attempts >= ?1",
                params![max_attempts],
            );
            return Err("pin_mismatch");
        };
        if used != 0 || expires_at < now_unix {
            return Err("pin_expired");
        }
        if failed >= max_attempts {
            return Err("pin_locked");
        }
        conn.execute("UPDATE pairing_pins SET used = 1 WHERE pin_hash = ?1", params![pin_hash])
            .map_err(|_| "pin_expired")?;
        Ok(())
    }

    pub fn upsert_paired_device(
        &self,
        device_id: &str,
        name: &str,
        os: &str,
        gpu_name: &str,
        public_key_hex: &str,
        session_token: &str,
    ) -> Result<(), String> {
        let now = Utc::now().to_rfc3339();
        let tok_hash = hash_secret_hex(session_token);
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO paired_devices (device_id, name, os, gpu_name, public_key_hex, session_token_hash, paired_at, last_seen, revoked)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, 0)
             ON CONFLICT(device_id) DO UPDATE SET
                name = excluded.name,
                os = excluded.os,
                gpu_name = excluded.gpu_name,
                public_key_hex = excluded.public_key_hex,
                session_token_hash = excluded.session_token_hash,
                last_seen = excluded.last_seen,
                revoked = 0",
            params![device_id, name, os, gpu_name, public_key_hex, tok_hash, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn verify_paired_session(&self, device_id: &str, session_token: &str) -> bool {
        let tok_hash = hash_secret_hex(session_token);
        let conn = self.conn.lock().unwrap();
        let row: Option<(String, i64)> = conn
            .query_row(
                "SELECT session_token_hash, revoked FROM paired_devices WHERE device_id = ?1",
                params![device_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .ok()
            .flatten();
        match row {
            Some((stored_hash, revoked)) => {
                revoked == 0 && lemon_protocol::identity::constant_time_eq(&stored_hash, &tok_hash)
            }
            None => false,
        }
    }

    pub fn touch_paired_device(&self, device_id: &str) {
        let now = Utc::now().to_rfc3339();
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE paired_devices SET last_seen = ?1 WHERE device_id = ?2",
                params![now, device_id],
            );
        }
    }

    pub fn list_paired_devices(&self, online_ids: &std::collections::HashSet<String>) -> Vec<PairedDevicePublic> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = match conn.prepare(
            "SELECT device_id, name, os, gpu_name, public_key_hex, paired_at, last_seen, revoked
             FROM paired_devices ORDER BY paired_at DESC",
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        let rows = stmt
            .query_map([], |r| {
                let device_id: String = r.get(0)?;
                Ok(PairedDevicePublic {
                    online: online_ids.contains(&device_id),
                    device_id,
                    name: r.get(1)?,
                    os: r.get(2)?,
                    gpu_name: r.get(3)?,
                    public_key_hex: r.get(4)?,
                    paired_at: r.get(5)?,
                    last_seen: r.get(6)?,
                    revoked: r.get::<_, i64>(7)? != 0,
                })
            })
            .ok();
        rows.map(|it| it.flatten().collect()).unwrap_or_default()
    }

    pub fn revoke_paired_device(&self, device_id: &str) -> bool {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE paired_devices SET revoked = 1 WHERE device_id = ?1",
            params![device_id],
        )
        .map(|n| n > 0)
        .unwrap_or(false)
    }

    // --- Agent Spaces (Memories + FTS5, Skills, Files) ---

    pub fn upsert_memory(&self, agent_id: &str, mem: &AgentMemoryItem) -> Result<(), String> {
        let tags_json = serde_json::to_string(&mem.tags).unwrap_or_else(|_| "[]".to_string());
        let tags_flat = mem.tags.join(" ");
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO agent_memories (id, agent_id, title, content, category, pinned, tags_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(agent_id, id) DO UPDATE SET
                title = excluded.title,
                content = excluded.content,
                category = excluded.category,
                pinned = excluded.pinned,
                tags_json = excluded.tags_json,
                updated_at = excluded.updated_at",
            params![
                mem.id,
                agent_id,
                mem.title,
                mem.content,
                mem.category,
                if mem.pinned { 1 } else { 0 },
                tags_json,
                mem.created_at,
                mem.updated_at
            ],
        )
        .map_err(|e| e.to_string())?;
        let _ = conn.execute(
            "DELETE FROM agent_memories_fts WHERE agent_id = ?1 AND memory_id = ?2",
            params![agent_id, mem.id],
        );
        let _ = conn.execute(
            "INSERT INTO agent_memories_fts (agent_id, memory_id, title, content, tags)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![agent_id, mem.id, mem.title, mem.content, tags_flat],
        );
        Ok(())
    }

    pub fn delete_memory(&self, agent_id: &str, memory_id: &str) -> Result<bool, String> {
        let conn = self.conn.lock().unwrap();
        let n = conn
            .execute(
                "DELETE FROM agent_memories WHERE agent_id = ?1 AND id = ?2",
                params![agent_id, memory_id],
            )
            .map_err(|e| e.to_string())?;
        let _ = conn.execute(
            "DELETE FROM agent_memories_fts WHERE agent_id = ?1 AND memory_id = ?2",
            params![agent_id, memory_id],
        );
        Ok(n > 0)
    }

    pub fn search_memories_fts(&self, query: &str, agent_id: Option<&str>, limit: usize) -> Vec<(String, AgentMemoryItem)> {
        let conn = self.conn.lock().unwrap();
        let q = query.trim();
        let mut results = Vec::new();
        if !q.is_empty() {
            // Safe FTS5 query with fallback to LIKE for CJK substrings
            let safe_q = q.replace('"', " ").replace('\'', " ");
            let sql = if agent_id.is_some() {
                "SELECT m.agent_id, m.id, m.title, m.content, m.category, m.pinned, m.tags_json, m.created_at, m.updated_at
                 FROM agent_memories_fts f
                 JOIN agent_memories m ON m.agent_id = f.agent_id AND m.id = f.memory_id
                 WHERE agent_memories_fts MATCH ?1 AND m.agent_id = ?2
                 ORDER BY m.pinned DESC, m.updated_at DESC LIMIT ?3"
            } else {
                "SELECT m.agent_id, m.id, m.title, m.content, m.category, m.pinned, m.tags_json, m.created_at, m.updated_at
                 FROM agent_memories_fts f
                 JOIN agent_memories m ON m.agent_id = f.agent_id AND m.id = f.memory_id
                 WHERE agent_memories_fts MATCH ?1
                 ORDER BY m.pinned DESC, m.updated_at DESC LIMIT ?2"
            };
            let fts_res = if let Some(aid) = agent_id {
                conn.prepare(sql).and_then(|mut s| {
                    let rows = s.query_map(params![safe_q, aid, limit as i64], map_memory_with_agent)?;
                    Ok(rows.flatten().collect::<Vec<_>>())
                })
            } else {
                conn.prepare(sql).and_then(|mut s| {
                    let rows = s.query_map(params![safe_q, limit as i64], map_memory_with_agent)?;
                    Ok(rows.flatten().collect::<Vec<_>>())
                })
            };
            if let Ok(rows) = fts_res {
                results = rows;
            }
            if results.is_empty() {
                let like = format!("%{q}%");
                let lsql = if agent_id.is_some() {
                    "SELECT agent_id, id, title, content, category, pinned, tags_json, created_at, updated_at
                     FROM agent_memories
                     WHERE agent_id = ?1 AND (title LIKE ?2 OR content LIKE ?2 OR tags_json LIKE ?2)
                     ORDER BY pinned DESC, updated_at DESC LIMIT ?3"
                } else {
                    "SELECT agent_id, id, title, content, category, pinned, tags_json, created_at, updated_at
                     FROM agent_memories
                     WHERE title LIKE ?1 OR content LIKE ?1 OR tags_json LIKE ?1
                     ORDER BY pinned DESC, updated_at DESC LIMIT ?2"
                };
                let lres = if let Some(aid) = agent_id {
                    conn.prepare(lsql).and_then(|mut s| {
                        let rows = s.query_map(params![aid, like, limit as i64], map_memory_with_agent)?;
                        Ok(rows.flatten().collect::<Vec<_>>())
                    })
                } else {
                    conn.prepare(lsql).and_then(|mut s| {
                        let rows = s.query_map(params![like, limit as i64], map_memory_with_agent)?;
                        Ok(rows.flatten().collect::<Vec<_>>())
                    })
                };
                if let Ok(rows) = lres {
                    results = rows;
                }
            }
        } else {
            let lsql = if agent_id.is_some() {
                "SELECT agent_id, id, title, content, category, pinned, tags_json, created_at, updated_at
                 FROM agent_memories WHERE agent_id = ?1 ORDER BY pinned DESC, updated_at DESC LIMIT ?2"
            } else {
                "SELECT agent_id, id, title, content, category, pinned, tags_json, created_at, updated_at
                 FROM agent_memories ORDER BY pinned DESC, updated_at DESC LIMIT ?1"
            };
            let lres = if let Some(aid) = agent_id {
                conn.prepare(lsql).and_then(|mut s| {
                    let rows = s.query_map(params![aid, limit as i64], map_memory_with_agent)?;
                    Ok(rows.flatten().collect::<Vec<_>>())
                })
            } else {
                conn.prepare(lsql).and_then(|mut s| {
                    let rows = s.query_map(params![limit as i64], map_memory_with_agent)?;
                    Ok(rows.flatten().collect::<Vec<_>>())
                })
            };
            if let Ok(rows) = lres {
                results = rows;
            }
        }
        results
    }

    pub fn upsert_skill(&self, agent_id: &str, sk: &AgentSkillItem) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO agent_skills (id, agent_id, name, description, trigger_text, instructions, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(agent_id, id) DO UPDATE SET
                name = excluded.name,
                description = excluded.description,
                trigger_text = excluded.trigger_text,
                instructions = excluded.instructions,
                enabled = excluded.enabled,
                updated_at = excluded.updated_at",
            params![
                sk.id,
                agent_id,
                sk.name,
                sk.description,
                sk.trigger,
                sk.instructions,
                if sk.enabled { 1 } else { 0 },
                sk.created_at,
                sk.updated_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_skill(&self, agent_id: &str, skill_id: &str) -> Result<bool, String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM agent_skills WHERE agent_id = ?1 AND id = ?2",
            params![agent_id, skill_id],
        )
        .map(|n| n > 0)
        .map_err(|e| e.to_string())
    }

    pub fn upsert_file(&self, agent_id: &str, name: &str, content: &str) -> Result<AgentWorkspaceFile, String> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO agent_files (agent_id, name, content, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(agent_id, name) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at",
            params![agent_id, name, content, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(AgentWorkspaceFile {
            name: name.to_string(),
            size_bytes: content.len(),
            content: content.to_string(),
            updated_at: now,
        })
    }

    pub fn delete_file(&self, agent_id: &str, name: &str) -> Result<bool, String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM agent_files WHERE agent_id = ?1 AND name = ?2",
            params![agent_id, name],
        )
        .map(|n| n > 0)
        .map_err(|e| e.to_string())
    }

    pub fn agent_space_exists(&self, agent_id: &str) -> bool {
        let conn = self.conn.lock().unwrap();
        let m: i64 = conn
            .query_row("SELECT COUNT(*) FROM agent_memories WHERE agent_id = ?1", params![agent_id], |r| r.get(0))
            .unwrap_or(0);
        let s: i64 = conn
            .query_row("SELECT COUNT(*) FROM agent_skills WHERE agent_id = ?1", params![agent_id], |r| r.get(0))
            .unwrap_or(0);
        let f: i64 = conn
            .query_row("SELECT COUNT(*) FROM agent_files WHERE agent_id = ?1", params![agent_id], |r| r.get(0))
            .unwrap_or(0);
        (m + s + f) > 0
    }

    pub fn get_agent_space(&self, agent_id: &str) -> AgentSpaceSnapshot {
        let conn = self.conn.lock().unwrap();
        let memories: Vec<AgentMemoryItem> = conn
            .prepare(
                "SELECT id, title, content, category, pinned, tags_json, created_at, updated_at
                 FROM agent_memories WHERE agent_id = ?1 ORDER BY pinned DESC, updated_at DESC",
            )
            .and_then(|mut s| {
                let rows = s.query_map(params![agent_id], |r| {
                    let tags_str: String = r.get(5)?;
                    Ok(AgentMemoryItem {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        content: r.get(2)?,
                        category: r.get(3)?,
                        pinned: r.get::<_, i64>(4)? != 0,
                        tags: serde_json::from_str(&tags_str).unwrap_or_default(),
                        created_at: r.get(6)?,
                        updated_at: r.get(7)?,
                    })
                })?;
                Ok(rows.flatten().collect())
            })
            .unwrap_or_default();

        let skills: Vec<AgentSkillItem> = conn
            .prepare(
                "SELECT id, name, description, trigger_text, instructions, enabled, created_at, updated_at
                 FROM agent_skills WHERE agent_id = ?1 ORDER BY updated_at DESC",
            )
            .and_then(|mut s| {
                let rows = s.query_map(params![agent_id], |r| {
                    Ok(AgentSkillItem {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        description: r.get(2)?,
                        trigger: r.get(3)?,
                        instructions: r.get(4)?,
                        enabled: r.get::<_, i64>(5)? != 0,
                        created_at: r.get(6)?,
                        updated_at: r.get(7)?,
                    })
                })?;
                Ok(rows.flatten().collect())
            })
            .unwrap_or_default();

        let files: Vec<AgentWorkspaceFile> = conn
            .prepare(
                "SELECT name, content, updated_at FROM agent_files WHERE agent_id = ?1 ORDER BY name ASC",
            )
            .and_then(|mut s| {
                let rows = s.query_map(params![agent_id], |r| {
                    let content: String = r.get(1)?;
                    Ok(AgentWorkspaceFile {
                        name: r.get(0)?,
                        size_bytes: content.len(),
                        content,
                        updated_at: r.get(2)?,
                    })
                })?;
                Ok(rows.flatten().collect())
            })
            .unwrap_or_default();

        let updated_at = memories
            .iter()
            .map(|m| m.updated_at.as_str())
            .chain(skills.iter().map(|s| s.updated_at.as_str()))
            .chain(files.iter().map(|f| f.updated_at.as_str()))
            .max()
            .map(|s| s.to_string())
            .unwrap_or_else(|| Utc::now().to_rfc3339());

        AgentSpaceSnapshot {
            agent_id: agent_id.to_string(),
            workspace_path: format!("sqlite://agent-workspaces/{agent_id}"),
            memories,
            skills,
            files,
            updated_at,
        }
    }

    pub fn list_agent_ids(&self) -> Vec<String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = match conn.prepare(
            "SELECT agent_id FROM agent_memories
             UNION SELECT agent_id FROM agent_skills
             UNION SELECT agent_id FROM agent_files
             ORDER BY agent_id ASC",
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        stmt.query_map([], |r| r.get(0))
            .map(|it| it.flatten().collect())
            .unwrap_or_default()
    }

    pub fn list_agent_space_summaries(&self) -> Vec<AgentSpaceSummary> {
        let ids = self.list_agent_ids();
        ids.into_iter()
            .map(|id| {
                let snap = self.get_agent_space(&id);
                AgentSpaceSummary {
                    agent_id: id,
                    workspace_path: snap.workspace_path,
                    memory_count: snap.memories.len(),
                    pinned_memory_count: snap.memories.iter().filter(|m| m.pinned).count(),
                    skill_count: snap.skills.len(),
                    enabled_skill_count: snap.skills.iter().filter(|s| s.enabled).count(),
                    file_count: snap.files.len(),
                    updated_at: snap.updated_at,
                }
            })
            .collect()
    }

    // --- Battle Reports ---

    pub fn upsert_battle_report(&self, report: &BattleReportCard) -> Result<(), String> {
        let payload = serde_json::to_string(report).map_err(|e| e.to_string())?;
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO battle_reports (id, topic, pinned, payload_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET
                topic = excluded.topic,
                pinned = excluded.pinned,
                payload_json = excluded.payload_json,
                updated_at = excluded.updated_at",
            params![
                report.id,
                report.topic,
                if report.pinned { 1 } else { 0 },
                payload,
                report.created_at,
                report.updated_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_battle_reports(&self) -> Vec<BattleReportCard> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = match conn.prepare(
            "SELECT payload_json FROM battle_reports ORDER BY pinned DESC, updated_at DESC LIMIT 200",
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        stmt.query_map([], |r| r.get::<_, String>(0))
            .ok()
            .map(|it| {
                it.flatten()
                    .filter_map(|raw| serde_json::from_str::<BattleReportCard>(&raw).ok())
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn get_battle_report(&self, id: &str) -> Option<BattleReportCard> {
        let conn = self.conn.lock().unwrap();
        let raw: String = conn
            .query_row("SELECT payload_json FROM battle_reports WHERE id = ?1", params![id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()?;
        serde_json::from_str(&raw).ok()
    }

    pub fn delete_battle_report(&self, id: &str) -> bool {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM battle_reports WHERE id = ?1", params![id])
            .map(|n| n > 0)
            .unwrap_or(false)
    }

    // --- Autonomous Harness Runs, Steps & Standing Orders ---

    pub fn upsert_agent_run(&self, run: &AgentRunRecord) -> Result<(), String> {
        let payload = serde_json::to_string(run).map_err(|e| e.to_string())?;
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO agent_runs (id, agent_id, status, payload_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET
                agent_id = excluded.agent_id,
                status = excluded.status,
                payload_json = excluded.payload_json,
                updated_at = excluded.updated_at",
            params![run.id, run.agent_id, run.status, payload, run.created_at, run.updated_at],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_agent_run(&self, run_id: &str) -> Option<AgentRunRecord> {
        let conn = self.conn.lock().unwrap();
        let raw: String = conn
            .query_row(
                "SELECT payload_json FROM agent_runs WHERE id = ?1",
                params![run_id],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten()?;
        serde_json::from_str(&raw).ok()
    }

    pub fn list_agent_runs(&self, limit: usize, agent_id: Option<&str>) -> Vec<AgentRunRecord> {
        let capped = limit.clamp(1, 200) as i64;
        let conn = self.conn.lock().unwrap();
        let filter_agent = agent_id.map(str::trim).filter(|s| !s.is_empty());
        if let Some(aid) = filter_agent {
            conn.prepare(
                "SELECT payload_json FROM agent_runs
                 WHERE agent_id = ?1
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT ?2",
            )
            .and_then(|mut s| {
                let rows = s.query_map(params![aid, capped], |r| r.get::<_, String>(0))?;
                Ok(rows
                    .flatten()
                    .filter_map(|raw| serde_json::from_str::<AgentRunRecord>(&raw).ok())
                    .collect())
            })
            .unwrap_or_default()
        } else {
            conn.prepare(
                "SELECT payload_json FROM agent_runs
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT ?1",
            )
            .and_then(|mut s| {
                let rows = s.query_map(params![capped], |r| r.get::<_, String>(0))?;
                Ok(rows
                    .flatten()
                    .filter_map(|raw| serde_json::from_str::<AgentRunRecord>(&raw).ok())
                    .collect())
            })
            .unwrap_or_default()
        }
    }

    pub fn append_run_step(&self, step: &AgentRunStep) -> Result<(), String> {
        let payload = serde_json::to_string(step).map_err(|e| e.to_string())?;
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO agent_run_steps (id, run_id, step_index, payload_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET
                step_index = excluded.step_index,
                payload_json = excluded.payload_json,
                created_at = excluded.created_at",
            params![step.id, step.run_id, step.step_index as i64, payload, step.created_at],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_run_steps(&self, run_id: &str) -> Vec<AgentRunStep> {
        let conn = self.conn.lock().unwrap();
        conn.prepare(
            "SELECT payload_json FROM agent_run_steps
             WHERE run_id = ?1
             ORDER BY step_index ASC, created_at ASC, rowid ASC",
        )
        .and_then(|mut s| {
            let rows = s.query_map(params![run_id], |r| r.get::<_, String>(0))?;
            Ok(rows
                .flatten()
                .filter_map(|raw| serde_json::from_str::<AgentRunStep>(&raw).ok())
                .collect())
        })
        .unwrap_or_default()
    }

    pub fn upsert_standing_order(&self, order: &StandingOrder) -> Result<(), String> {
        let payload = serde_json::to_string(order).map_err(|e| e.to_string())?;
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO standing_orders (id, agent_id, enabled, payload_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET
                agent_id = excluded.agent_id,
                enabled = excluded.enabled,
                payload_json = excluded.payload_json,
                updated_at = excluded.updated_at",
            params![
                order.id,
                order.agent_id,
                if order.enabled { 1 } else { 0 },
                payload,
                order.created_at,
                order.updated_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_standing_order(&self, id: &str) -> Option<StandingOrder> {
        let conn = self.conn.lock().unwrap();
        let raw: String = conn
            .query_row(
                "SELECT payload_json FROM standing_orders WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten()?;
        serde_json::from_str(&raw).ok()
    }

    pub fn list_standing_orders(&self) -> Vec<StandingOrder> {
        let conn = self.conn.lock().unwrap();
        conn.prepare(
            "SELECT payload_json FROM standing_orders
             ORDER BY enabled DESC, updated_at DESC, rowid DESC",
        )
        .and_then(|mut s| {
            let rows = s.query_map([], |r| r.get::<_, String>(0))?;
            Ok(rows
                .flatten()
                .filter_map(|raw| serde_json::from_str::<StandingOrder>(&raw).ok())
                .collect())
        })
        .unwrap_or_default()
    }

    pub fn delete_standing_order(&self, id: &str) -> bool {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM standing_orders WHERE id = ?1", params![id])
            .map(|n| n > 0)
            .unwrap_or(false)
    }

    pub fn count_runs_today(&self) -> usize {
        let today = Utc::now().format("%Y-%m-%d").to_string();
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT COUNT(*) FROM agent_runs WHERE substr(created_at, 1, 10) = ?1",
            params![today],
            |r| r.get::<_, i64>(0),
        )
        .unwrap_or(0)
        .max(0) as usize
    }
}

fn map_memory_with_agent(r: &rusqlite::Row<'_>) -> rusqlite::Result<(String, AgentMemoryItem)> {
    let agent_id: String = r.get(0)?;
    let tags_str: String = r.get(6)?;
    Ok((
        agent_id,
        AgentMemoryItem {
            id: r.get(1)?,
            title: r.get(2)?,
            content: r.get(3)?,
            category: r.get(4)?,
            pinned: r.get::<_, i64>(5)? != 0,
            tags: serde_json::from_str(&tags_str).unwrap_or_default(),
            created_at: r.get(7)?,
            updated_at: r.get(8)?,
        },
    ))
}
