use std::sync::Arc;

use axum::body::Body;
use axum::extract::State;
use axum::http::{header, StatusCode, Uri};
use axum::response::Response;

use crate::state::AppState;

#[cfg(feature = "embed-dist")]
#[derive(rust_embed::RustEmbed)]
#[folder = "../../dist"]
struct EmbeddedDist;

fn is_no_cache_asset(path: &str) -> bool {
    matches!(
        path,
        "" | "index.html" | "sw.js" | "registerSW.js" | "manifest.webmanifest"
    ) || path.ends_with(".html")
}

fn build_response(bytes: Vec<u8>, rel_path: &str) -> Response {
    let mime = mime_guess::from_path(rel_path).first_or_octet_stream();
    let cache = if is_no_cache_asset(rel_path) {
        "no-cache, no-store, must-revalidate"
    } else if rel_path.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "public, max-age=3600"
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime.as_ref())
        .header(header::CACHE_CONTROL, cache)
        .body(Body::from(bytes))
        .unwrap_or_else(|_| Response::new(Body::empty()))
}

fn read_from_disk(state: &AppState, rel: &str) -> Option<(Vec<u8>, String)> {
    let root = state.dist_dir.as_ref()?;
    if rel.contains("..") {
        return None;
    }
    let target = if rel.is_empty() {
        root.join("index.html")
    } else {
        root.join(rel)
    };
    if target.is_file() {
        let bytes = std::fs::read(&target).ok()?;
        let effective = if rel.is_empty() { "index.html" } else { rel };
        return Some((bytes, effective.to_string()));
    }
    None
}

#[cfg(feature = "embed-dist")]
fn read_from_embed(rel: &str) -> Option<(Vec<u8>, String)> {
    let effective = if rel.is_empty() { "index.html" } else { rel };
    let file = EmbeddedDist::get(effective)?;
    Some((file.data.into_owned(), effective.to_string()))
}

#[cfg(not(feature = "embed-dist"))]
fn read_from_embed(_rel: &str) -> Option<(Vec<u8>, String)> {
    None
}

pub async fn serve_static_or_spa(State(state): State<Arc<AppState>>, uri: Uri) -> Response {
    let raw_path = uri.path().trim_start_matches('/');
    let rel = raw_path.split('?').next().unwrap_or("");

    // Never return SPA HTML for unknown /api/* paths
    if rel == "api" || rel.starts_with("api/") {
        let body = serde_json::json!({
            "error": "API route not found",
            "code": "NOT_FOUND",
            "path": uri.path()
        });
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
            .body(Body::from(body.to_string()))
            .unwrap();
    }

    if let Some((bytes, effective)) = read_from_disk(&state, rel).or_else(|| read_from_embed(rel)) {
        return build_response(bytes, &effective);
    }

    // SPA fallback to index.html for client-side navigation
    if let Some((bytes, _)) = read_from_disk(&state, "").or_else(|| read_from_embed("")) {
        return build_response(bytes, "index.html");
    }

    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(Body::from("Lemon frontend dist/ not found"))
        .unwrap()
}
