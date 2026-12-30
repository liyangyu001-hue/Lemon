use std::path::PathBuf;
use std::sync::Arc;

use lemon_worker::{run_worker, WorkerConfig, APP_VERSION};
use tokio::sync::watch;

fn print_help() {
    println!(
        "lemon-worker v{APP_VERSION} — Lean Rust LAN Worker for Lemon AI Studio\n\
         Usage:\n\
         \tlemon-worker [OPTIONS]\n\n\
         Options:\n\
         \t--master <url>         Master URL (omit to auto-discover via mDNS _lemon._tcp.local.)\n\
         \t--pin <6-digit>        One-time 6-digit pairing PIN from Master UI\n\
         \t--token <token>        Legacy static cluster token (fallback)\n\
         \t--name <name>          Display name for this PC\n\
         \t--slots <count>        Worker slot count (default: 4)\n\
         \t--tags <a,b,c>         Comma-separated capability tags\n\
         \t--allow-screen         Opt-in: allow Master to capture on-demand screen snapshots\n\
         \t--allow-gui            Opt-in: allow Master to execute validated GUI actions (SendInput)\n\
         \t--identity-dir <path>  Directory for worker-identity.json\n\
         \t--version              Print version\n\
         \t--help                 Show help"
    );
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info".into()),
        )
        .init();

    let mut cfg = WorkerConfig::default();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0usize;
    while i < args.len() {
        match args[i].as_str() {
            "--help" | "-h" => {
                print_help();
                return;
            }
            "--version" | "-v" => {
                println!("{APP_VERSION}");
                return;
            }
            "--master" => {
                i += 1;
                if let Some(v) = args.get(i) { cfg.master_url = Some(v.clone()); }
            }
            "--pin" => {
                i += 1;
                if let Some(v) = args.get(i) { cfg.pin = Some(v.clone()); }
            }
            "--token" => {
                i += 1;
                if let Some(v) = args.get(i) { cfg.legacy_token = Some(v.clone()); }
            }
            "--name" => {
                i += 1;
                if let Some(v) = args.get(i) { cfg.name = v.clone(); }
            }
            "--slots" => {
                i += 1;
                if let Some(v) = args.get(i) {
                    if let Ok(n) = v.parse::<u32>() { cfg.slots = n.clamp(1, 16); }
                }
            }
            "--tags" => {
                i += 1;
                if let Some(v) = args.get(i) {
                    cfg.tags = v.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
                }
            }
            "--allow-screen" => {
                cfg.screen_enabled = true;
            }
            "--allow-gui" => {
                cfg.gui_control_enabled = true;
            }
            "--identity-dir" => {
                i += 1;
                if let Some(v) = args.get(i) { cfg.identity_dir = PathBuf::from(v); }
            }
            other => {
                eprintln!("Unknown option: {other}");
                print_help();
                std::process::exit(1);
            }
        }
        i += 1;
    }

    let (tx, rx) = watch::channel(false);
    tokio::spawn(async move {
        let _ = tokio::signal::ctrl_c().await;
        let _ = tx.send(true);
    });

    if let Err(e) = run_worker(cfg, rx, Arc::new(|_| {})).await {
        eprintln!("lemon-worker exited with error: {e}");
        std::process::exit(1);
    }
}
