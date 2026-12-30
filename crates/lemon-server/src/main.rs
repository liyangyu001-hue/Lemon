use std::path::PathBuf;

use lemon_server::{start_server, ServerConfig};

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info".into()),
        )
        .init();

    let port = std::env::var("PORT")
        .ok()
        .and_then(|v| v.parse::<u16>().ok())
        .unwrap_or(3000);
    let data_dir = std::env::var("LEMON_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("./data"));
    let dist_dir = std::env::var("LEMON_DIST_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("./dist"));

    let mut handle = start_server(ServerConfig {
        host: "0.0.0.0".into(),
        port,
        data_dir,
        dist_dir: if dist_dir.exists() { Some(dist_dir) } else { None },
        enable_mdns: true,
        desktop_bridge_secret: uuid::Uuid::new_v4().simple().to_string(),
    })
    .await
    .expect("failed to start lemon-server");

    println!(
        "Lemon Server v{} listening on http://0.0.0.0:{} (Device ID: {})",
        env!("CARGO_PKG_VERSION"),
        handle.port,
        handle.state.identity.device_id
    );

    let _ = tokio::signal::ctrl_c().await;
    handle.shutdown();
}
