use std::{
    hash::{BuildHasher, RandomState},
    net::{IpAddr, UdpSocket},
    path::PathBuf,
    sync::{Arc, Mutex},
};

use axum::{
    Router,
    extract::{Path, Request, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
};
use tower_http::services::ServeFile;

#[derive(Clone)]
pub struct SharedFile {
    pub token: String,
    pub path: PathBuf,
    pub mime: String,
}

/// Only the file chosen last is reachable from the LAN, behind an unguessable URL.
pub type Shared = Arc<Mutex<Option<SharedFile>>>;

impl SharedFile {
    pub fn new(path: PathBuf) -> Result<Self, String> {
        if !path.is_file() {
            return Err("File non trovato".into());
        }
        let extension = path.extension().unwrap_or_default().to_string_lossy();
        // RandomState is seeded by the OS, so the token cannot be guessed.
        let token = format!(
            "{:016x}{:016x}.{extension}",
            RandomState::new().hash_one(0),
            RandomState::new().hash_one(1)
        );
        let mime = mime_guess::from_path(&path)
            .first_or_octet_stream()
            .to_string();
        Ok(Self { token, path, mime })
    }

    pub fn url(&self, port: u16, reachable_from: IpAddr) -> Result<String, String> {
        let ip = local_ip(reachable_from).map_err(|e| format!("Rete non disponibile: {e}"))?;
        Ok(format!("http://{ip}:{port}/{}", self.token))
    }
}

/// The address of this computer on the network that leads to `target`. Sends no packets.
fn local_ip(target: IpAddr) -> std::io::Result<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0")?;
    socket.connect((target, 9))?;
    Ok(socket.local_addr()?.ip())
}

pub fn router(shared: Shared) -> Router {
    Router::new()
        .route("/{token}", get(serve))
        .with_state(shared)
}

async fn serve(State(shared): State<Shared>, Path(token): Path<String>, req: Request) -> Response {
    let file = shared.lock().unwrap().clone();
    match file {
        Some(file) if file.token == token => match ServeFile::new(file.path).try_call(req).await {
            Ok(response) => response.into_response(),
            Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
        },
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpStream,
    };

    fn request(port: u16, path: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(
            stream,
            "GET /{path} HTTP/1.1\r\nHost: x\r\nRange: bytes=2-4\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    }

    #[test]
    fn serves_ranges_of_the_shared_file_only() {
        let path = std::env::temp_dir().join(format!("crust-test-{}.mp4", std::process::id()));
        std::fs::write(&path, "0123456789").unwrap();
        let file = SharedFile::new(path.clone()).unwrap();
        let token = file.token.clone();
        let shared: Shared = Arc::new(Mutex::new(Some(file)));

        let runtime = tokio::runtime::Runtime::new().unwrap();
        let listener = runtime
            .block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))
            .unwrap();
        let port = listener.local_addr().unwrap().port();
        runtime.spawn(axum::serve(listener, router(shared.clone())).into_future());

        let response = request(port, &token);
        assert!(response.starts_with("HTTP/1.1 206"), "{response}");
        assert!(response.contains("content-type: video/mp4"), "{response}");
        assert!(response.ends_with("\r\n\r\n234"), "{response}");
        assert!(request(port, "wrong.mp4").starts_with("HTTP/1.1 404"));

        *shared.lock().unwrap() = None;
        assert!(request(port, &token).starts_with("HTTP/1.1 404"));
        std::fs::remove_file(path).unwrap();
    }
}
