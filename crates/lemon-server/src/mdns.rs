use std::sync::atomic::Ordering;
use std::sync::Arc;

use chrono::Utc;
use lemon_protocol::mdns::{build_txt_properties, parse_txt_peer, MDNS_SERVICE_TYPE};
use mdns_sd::{ServiceDaemon, ServiceEvent, ServiceInfo};
use tracing::{info, warn};

use crate::state::{AppState, APP_VERSION};

/// Starts mDNS advertiser and background browser for `_lemon._tcp.local.`.
/// Fails gracefully on CI/sandbox hosts where UDP multicast is restricted.
pub fn spawn_mdns_service(state: Arc<AppState>) {
    let daemon = match ServiceDaemon::new() {
        Ok(d) => d,
        Err(e) => {
            warn!("mDNS daemon unavailable (continuing without LAN discovery): {e}");
            return;
        }
    };

    let host_name = sysinfo::System::host_name().unwrap_or_else(|| "lemon-host".to_string());
    let clean_instance: String = format!("lemon-{}", &state.identity.device_id[4..12])
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    let dns_host = format!("{}.local.", clean_instance.to_lowercase());
    let local_ip = local_ip_address::local_ip()
        .map(|ip| ip.to_string())
        .unwrap_or_else(|_| "127.0.0.1".to_string());
    let props = build_txt_properties(&state.identity.device_id, &host_name, "master", APP_VERSION);

    if let Ok(info) = ServiceInfo::new(
        MDNS_SERVICE_TYPE,
        &clean_instance,
        &dns_host,
        &local_ip,
        state.port,
        Some(props),
    ) {
        if let Err(e) = daemon.register(info) {
            warn!("mDNS register warning: {e}");
        } else {
            state.mdns_active.store(true, Ordering::Relaxed);
            info!("mDNS advertising {MDNS_SERVICE_TYPE} at {local_ip}:{}", state.port);
        }
    }

    let receiver = match daemon.browse(MDNS_SERVICE_TYPE) {
        Ok(r) => r,
        Err(e) => {
            warn!("mDNS browse warning: {e}");
            return;
        }
    };

    tokio::spawn(async move {
        // Keep daemon alive for the lifetime of the browse loop
        let _daemon_guard = daemon;
        let my_device_id = state.identity.device_id.clone();
        loop {
            match tokio::task::spawn_blocking({
                let rx = receiver.clone();
                move || rx.recv_timeout(std::time::Duration::from_secs(5))
            })
            .await
            {
                Ok(Ok(ServiceEvent::ServiceResolved(info))) => {
                    let mut map = std::collections::HashMap::new();
                    for prop in info.get_properties().iter() {
                        map.insert(prop.key().to_string(), prop.val_str().to_string());
                    }
                    let host = info
                        .get_addresses_v4()
                        .iter()
                        .next()
                        .map(|a| a.to_string())
                        .unwrap_or_else(|| info.get_hostname().trim_end_matches('.').to_string());
                    if let Some(peer) = parse_txt_peer(&map, host, info.get_port(), Utc::now().to_rfc3339()) {
                        if peer.device_id == my_device_id {
                            continue;
                        }
                        let mut peers = state.discovered_peers.write().await;
                        if let Some(existing) = peers.iter_mut().find(|p| p.device_id == peer.device_id) {
                            *existing = peer;
                        } else {
                            peers.push(peer);
                        }
                    }
                }
                Ok(Ok(ServiceEvent::ServiceRemoved(_, fullname))) => {
                    let mut peers = state.discovered_peers.write().await;
                    peers.retain(|p| !fullname.contains(&p.name));
                }
                Ok(Ok(_)) => {}
                Ok(Err(_timeout)) => {}
                Err(_) => break,
            }
        }
    });
}
