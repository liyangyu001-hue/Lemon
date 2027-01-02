#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use lemon_server::{start_server, ServerConfig, ServerHandle};
use lemon_worker::{run_worker, WorkerConfig, WorkerStatusSnapshot};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio::sync::watch;

const DEFAULT_PORT: u16 = 3000;

struct RuntimeGuard {
    server: Mutex<Option<ServerHandle>>,
    worker_stop: watch::Sender<bool>,
    is_quitting: Mutex<bool>,
}

fn resolve_data_dir() -> PathBuf {
    // Keep exact same data directory as Electron v1.5.1 (%APPDATA%\lemon\data) for zero-loss migration
    if cfg!(windows) {
        if let Ok(appdata) = std::env::var("APPDATA") {
            return PathBuf::from(appdata).join("lemon").join("data");
        }
    }
    if cfg!(target_os = "macos") {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("lemon")
                .join("data");
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".config").join("lemon").join("data");
    }
    PathBuf::from("./data")
}

fn build_bridge_init_script(secret: &str, version: &str) -> String {
    format!(
        r#"(function() {{
  const KEY = {secret:?};
  const VER = {version:?};
  const headers = () => ({{ 'Content-Type': 'application/json', 'X-Lemon-Desktop-Key': KEY }});
  window.lemonDesktop = {{
    isElectron: true,
    isTauri: true,
    version: VER,
    getConfig: () => fetch('/api/v1/desktop/config', {{ headers: headers() }}).then(r => r.json()),
    saveConfig: (patch) => fetch('/api/v1/desktop/config', {{ method: 'POST', headers: headers(), body: JSON.stringify(patch || {{}}) }}).then(r => r.json()),
    setAutoLaunch: (enabled) => fetch('/api/v1/desktop/auto-launch', {{ method: 'POST', headers: headers(), body: JSON.stringify({{ enabled: !!enabled }}) }}).then(r => r.json()).then(d => !!d.enabled),
    getWorkerStatus: () => fetch('/api/v1/desktop/worker-status', {{ headers: headers() }}).then(r => r.json()),
    switchMode: async () => {{}},
    getAppInfo: () => fetch('/api/v1/desktop/info', {{ headers: headers() }}).then(r => r.json()),
    openPath: (targetPath) => fetch('/api/v1/desktop/open-path', {{ method: 'POST', headers: headers(), body: JSON.stringify({{ targetPath }}) }}).then(() => undefined),
  }};
}})();"#
    )
}

#[cfg(windows)]
fn copy_text_to_clipboard(text: &str) {
    use std::io::Write;
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    if let Ok(mut child) = std::process::Command::new("clip")
        .stdin(std::process::Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
    {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(text.as_bytes());
        }
        let _ = child.wait();
    }
}

#[cfg(not(windows))]
fn copy_text_to_clipboard(_text: &str) {}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn main() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("failed to build Tokio runtime");

    let data_dir = resolve_data_dir();
    let bridge_secret = uuid::Uuid::new_v4().simple().to_string();
    let port = std::env::var("LEMON_PORT")
        .ok()
        .and_then(|v| v.parse::<u16>().ok())
        .unwrap_or(DEFAULT_PORT);

    // Optional external dist/ override next to executable; otherwise serves compile-time embedded dist/
    let side_dist = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("dist")))
        .filter(|d| d.join("index.html").is_file());

    let handle = rt
        .block_on(start_server(ServerConfig {
            host: "0.0.0.0".into(),
            port,
            data_dir: data_dir.clone(),
            dist_dir: side_dist,
            enable_mdns: true,
            desktop_bridge_secret: bridge_secret.clone(),
        }))
        .expect("failed to start embedded Lemon Rust server");

    let actual_port = handle.port;
    let primary_url = handle.state.network_info().primary_url;
    let cluster_token = handle.state.effective_cluster_token();
    let app_state = handle.state.clone();
    let (worker_stop_tx, worker_stop_rx) = watch::channel(false);

    // Spawn built-in local WebSocket worker connecting directly to loopback master
    let worker_id_dir = data_dir.join("local-worker");
    let host_name = sysinfo::System::host_name().unwrap_or_else(|| "Lemon-Host".into());
    let initial_policy = app_state.load_remote_policy();
    rt.spawn(async move {
        let cfg = WorkerConfig {
            master_url: Some(format!("http://127.0.0.1:{actual_port}")),
            pin: None,
            legacy_token: Some(cluster_token),
            name: host_name,
            slots: 4,
            tags: vec![
                if cfg!(windows) { "windows" } else if cfg!(target_os = "macos") { "macos" } else { "linux" }.into(),
                "host".into(),
                "lan".into(),
            ],
            identity_dir: worker_id_dir,
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            screen_enabled: initial_policy.host_screen_enabled,
            gui_control_enabled: initial_policy.host_gui_control_enabled,
            allow_master_policy_toggle: true,
        };
        let state_ref = app_state.clone();
        let cb = Arc::new(move |snap: WorkerStatusSnapshot| {
            let s = state_ref.clone();
            tokio::spawn(async move {
                let mut w = s.desktop_worker_status.write().await;
                w.connected = snap.connected;
                w.gpu_name = snap.gpu_name;
                w.slot_count = snap.slot_count;
                w.last_error = snap.last_error;
            });
        });
        let _ = run_worker(cfg, worker_stop_rx, cb).await;
    });

    let guard = Arc::new(RuntimeGuard {
        server: Mutex::new(Some(handle)),
        worker_stop: worker_stop_tx,
        is_quitting: Mutex::new(false),
    });

    let guard_for_setup = guard.clone();
    let guard_for_exit = guard.clone();
    let init_script = build_bridge_init_script(&bridge_secret, env!("CARGO_PKG_VERSION"));
    let data_dir_for_tray = data_dir.clone();
    let primary_url_for_tray = primary_url.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .setup(move |app| {
            let url: tauri::Url = format!("http://127.0.0.1:{actual_port}/?appv={}", env!("CARGO_PKG_VERSION"))
                .parse()
                .expect("valid local URL");

            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("Lemon v0.3 · Rust 个人助手与多机协同工作台")
                .inner_size(1340.0, 860.0)
                .min_inner_size(960.0, 620.0)
                .initialization_script(&init_script)
                .build()?;

            let g_close = guard_for_setup.clone();
            let win_clone = win.clone();
            win.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let quitting = *g_close.is_quitting.lock().unwrap();
                    if !quitting {
                        api.prevent_close();
                        let _ = win_clone.hide();
                    }
                }
            });

            // System Tray
            let title_item = MenuItem::with_id(app, "status", "Lemon v0.3（Rust 主控台运行中）", false, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let open_item = MenuItem::with_id(app, "open", "打开窗口", true, None::<&str>)?;
            let copy_item = MenuItem::with_id(
                app,
                "copy_lan",
                format!("复制手机访问地址 ({primary_url_for_tray})"),
                true,
                None::<&str>,
            )?;
            let folder_item = MenuItem::with_id(app, "open_data", "打开数据目录", true, None::<&str>)?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "完全退出 Lemon", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&title_item, &sep1, &open_item, &copy_item, &folder_item, &sep2, &quit_item])?;

            let g_menu = guard_for_setup.clone();
            let lan_url_copy = primary_url_for_tray.clone();
            let data_open = data_dir_for_tray.clone();
            let icon = app.default_window_icon().cloned();

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Lemon v0.3 — Rust 个人助手与多机协同工作台")
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "open" => show_main_window(app),
                    "copy_lan" => copy_text_to_clipboard(&lan_url_copy),
                    "open_data" => {
                        let _ = open::that_detached(&data_open);
                    }
                    "quit" => {
                        *g_menu.is_quitting.lock().unwrap() = true;
                        let _ = g_menu.worker_stop.send(true);
                        if let Some(mut srv) = g_menu.server.lock().unwrap().take() {
                            srv.shutdown();
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(ic) = icon {
                tray_builder = tray_builder.icon(ic);
            }
            let _tray = tray_builder.build(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error building Lemon Tauri app")
        .run(move |_app, event| {
            if let tauri::RunEvent::Exit = event {
                let _ = guard_for_exit.worker_stop.send(true);
                if let Some(mut srv) = guard_for_exit.server.lock().unwrap().take() {
                    srv.shutdown();
                }
            }
        });
}
