use std::{
    hash::{BuildHasher, RandomState},
    net::{IpAddr, UdpSocket},
    path::PathBuf,
    sync::{Arc, Mutex},
};

use axum::{
    Router,
    extract::{Path, Request, State},
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use tower_http::services::ServeFile;

use crate::ffmpeg::{self, Extraction, Prepared, Track};

/// Tells DLNA devices that they can jump to any point; without it they refuse to seek.
pub const DLNA_FEATURES: &str =
    "DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000";

#[derive(Clone)]
pub struct SharedFile {
    pub token: String,
    pub path: PathBuf,
    pub mime: String,
    pub subtitles: Vec<Subtitle>,
    pub audio: Vec<Track>,
    /// In seconds, or 0 when unknown.
    pub duration: f32,
    /// The copy to send instead of the original, and the audio track it has.
    pub prepared: Option<(usize, Arc<Prepared>)>,
}

#[derive(Clone)]
pub struct Subtitle {
    /// What the user sees: the language, such as `it` in `film.it.srt`, with a title if the video
    /// has one (`ita · Forced`), or a file name. Empty for `film.srt`.
    pub label: String,
    pub language: String,
    source: Source,
}

#[derive(Clone)]
enum Source {
    File(PathBuf),
    Embedded(Arc<Extraction>, usize),
}

impl Subtitle {
    fn read(&self) -> std::io::Result<Vec<u8>> {
        match &self.source {
            Source::File(path) => std::fs::read(path),
            Source::Embedded(extraction, index) => extraction.read(*index),
        }
    }
}

/// Only the file chosen last, with its subtitles, is reachable from the LAN, behind an unguessable URL.
pub type Shared = Arc<Mutex<Option<SharedFile>>>;

impl SharedFile {
    pub fn new(path: PathBuf) -> Result<Self, String> {
        if !path.is_file() {
            return Err("File non trovato".into());
        }
        let token = new_token(&path);
        let mime = mime_of(&path);
        let (subtitles, probe) = if mime.starts_with("video/") {
            let probe = ffmpeg::probe(&path);
            let mut subtitles = find_subtitles(&path);
            subtitles.extend(embedded_subtitles(&path, &probe.subtitles, &token));
            (subtitles, probe)
        } else {
            Default::default()
        };
        Ok(Self {
            token,
            path,
            mime,
            subtitles,
            audio: probe.audio,
            duration: probe.duration,
            prepared: None,
        })
    }

    /// The same file, sent from another copy. The new address keeps the TV from mixing the two.
    pub fn with_prepared(&self, prepared: Option<(usize, Arc<Prepared>)>) -> Self {
        let mut file = Self {
            prepared,
            ..self.clone()
        };
        file.token = new_token(file.served());
        file.mime = mime_of(file.served());
        file
    }

    fn served(&self) -> &std::path::Path {
        match &self.prepared {
            Some((_, prepared)) => &prepared.path,
            None => &self.path,
        }
    }

    pub fn name(&self) -> String {
        let name = self.path.file_name().unwrap_or_default();
        name.to_string_lossy().into_owned()
    }

    pub fn add_subtitle(&mut self, path: PathBuf) -> Result<(), String> {
        if !path.is_file() || !is_subtitle(&path) {
            return Err("Scegli un file di sottotitoli .srt o .vtt".into());
        }
        let label = path.file_name().unwrap_or_default().to_string_lossy();
        self.subtitles.push(Subtitle {
            label: label.into_owned(),
            language: "und".into(),
            source: Source::File(path),
        });
        Ok(())
    }

    pub fn url(&self, port: u16, reachable_from: IpAddr) -> Result<String, String> {
        let ip = local_ip(reachable_from).map_err(|e| format!("Rete non disponibile: {e}"))?;
        Ok(format!("http://{ip}:{port}/{}", self.token))
    }
}

fn mime_of(path: &std::path::Path) -> String {
    mime_guess::from_path(path)
        .first_or_octet_stream()
        .to_string()
}

fn new_token(path: &std::path::Path) -> String {
    let extension = path.extension().unwrap_or_default().to_string_lossy();
    // RandomState is seeded by the OS, so the token cannot be guessed.
    format!(
        "{:016x}{:016x}.{extension}",
        RandomState::new().hash_one(0),
        RandomState::new().hash_one(1)
    )
}

fn is_subtitle(path: &std::path::Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("srt") || e.eq_ignore_ascii_case("vtt"))
}

/// Subtitles next to the video: `film.srt`, `film.it.srt`...
fn find_subtitles(video: &std::path::Path) -> Vec<Subtitle> {
    let stem = video.file_stem().unwrap_or_default().to_string_lossy();
    let entries = video.parent().and_then(|dir| dir.read_dir().ok());
    let mut found: Vec<_> = entries
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| is_subtitle(path))
        .filter_map(|path| {
            let name = path.file_stem()?.to_string_lossy().into_owned();
            let suffix = name.strip_prefix(&*stem)?;
            let label = match suffix {
                "" => "",
                _ => suffix.strip_prefix('.')?,
            };
            Some(Subtitle {
                label: label.into(),
                language: if label.is_empty() { "und" } else { label }.into(),
                source: Source::File(path),
            })
        })
        .collect();
    found.sort_by(|a, b| a.label.cmp(&b.label));
    found
}

/// Subtitles inside the video, extracted in the background.
fn embedded_subtitles(video: &std::path::Path, tracks: &[Track], token: &str) -> Vec<Subtitle> {
    if tracks.is_empty() {
        return Vec::new();
    }
    let Some(extraction) = Extraction::start(video, tracks, token).map(Arc::new) else {
        return Vec::new();
    };
    tracks
        .iter()
        .enumerate()
        .map(|(index, track)| Subtitle {
            label: track.label(),
            language: track.language.clone(),
            source: Source::Embedded(extraction.clone(), index),
        })
        .collect()
}

/// Chromecast only reads WebVTT, so SRT is converted on the fly.
fn to_vtt(bytes: Vec<u8>) -> String {
    // Old SRT files are often Latin-1, whose bytes are the first 256 Unicode characters.
    let text = String::from_utf8(bytes)
        .unwrap_or_else(|e| e.into_bytes().into_iter().map(char::from).collect());
    let text = text.trim_start_matches('\u{feff}');
    if text.starts_with("WEBVTT") {
        return text.into();
    }
    let mut vtt = String::from("WEBVTT\n\n");
    for line in text.lines() {
        if line.contains("-->") {
            vtt.push_str(&line.replace(',', "."));
        } else {
            vtt.push_str(line);
        }
        vtt.push('\n');
    }
    vtt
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
        .route("/{token}/{subtitle}", get(serve_subtitle))
        .with_state(shared)
}

async fn serve(State(shared): State<Shared>, Path(token): Path<String>, req: Request) -> Response {
    let file = shared.lock().unwrap().clone();
    match file {
        Some(file) if file.token == token => {
            match ServeFile::new(file.served()).try_call(req).await {
                Ok(response) => {
                    let mut response = with_cors(response.into_response());
                    let headers = response.headers_mut();
                    headers.insert(
                        "contentfeatures.dlna.org",
                        HeaderValue::from_static(DLNA_FEATURES),
                    );
                    headers.insert(
                        "transfermode.dlna.org",
                        HeaderValue::from_static("Streaming"),
                    );
                    response
                }
                Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
            }
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn serve_subtitle(
    State(shared): State<Shared>,
    Path((token, subtitle)): Path<(String, usize)>,
) -> Response {
    let file = shared.lock().unwrap().clone();
    let subtitle = file
        .filter(|file| file.token == token)
        .and_then(|file| file.subtitles.get(subtitle).cloned());
    let Some(subtitle) = subtitle else {
        return StatusCode::NOT_FOUND.into_response();
    };
    match tokio::task::spawn_blocking(move || subtitle.read()).await {
        Ok(Ok(bytes)) => {
            with_cors(([(header::CONTENT_TYPE, "text/vtt")], to_vtt(bytes)).into_response())
        }
        _ => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// Chromecast refuses subtitles, and any media that has them, without this header.
fn with_cors(mut response: Response) -> Response {
    response.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    response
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

    #[test]
    fn finds_and_serves_only_the_subtitles_of_the_video() {
        let dir = std::env::temp_dir().join(format!("crust-subs-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["film.en.vtt", "film2.srt", "film.txt"] {
            std::fs::write(dir.join(name), "WEBVTT\n").unwrap();
        }
        std::fs::write(dir.join("film.mp4"), "not a video").unwrap();
        let srt = b"1\r\n00:00:01,500 --> 00:00:02,000\r\nPerch\xe9, s\xec\r\n";
        std::fs::write(dir.join("film.it.srt"), srt).unwrap();

        let mut file = SharedFile::new(dir.join("film.mp4")).unwrap();
        let labels: Vec<_> = file.subtitles.iter().map(|s| s.label.as_str()).collect();
        assert_eq!(labels, ["en", "it"]);
        assert!(file.add_subtitle(dir.join("film.txt")).is_err());

        let token = file.token.clone();
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let listener = runtime
            .block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))
            .unwrap();
        let port = listener.local_addr().unwrap().port();
        let shared: Shared = Arc::new(Mutex::new(Some(file)));
        runtime.spawn(axum::serve(listener, router(shared)).into_future());

        let response = request(port, &format!("{token}/1"));
        assert!(response.contains("content-type: text/vtt"), "{response}");
        assert!(
            response.contains("access-control-allow-origin: *"),
            "{response}"
        );
        assert!(
            response.ends_with("WEBVTT\n\n1\n00:00:01.500 --> 00:00:02.000\nPerché, sì\n"),
            "{response}"
        );
        assert!(request(port, &format!("{token}/2")).starts_with("HTTP/1.1 404"));
        assert!(request(port, "wrong/1").starts_with("HTTP/1.1 404"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn serves_the_subtitles_inside_the_video() {
        let dir = std::env::temp_dir().join(format!("crust-embedded-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let Some(video) = ffmpeg::make_test_video(&dir) else {
            eprintln!("skipped: FFmpeg is not installed");
            return;
        };
        let file = SharedFile::new(video).unwrap();
        let labels: Vec<_> = file.subtitles.iter().map(|s| s.label.as_str()).collect();
        assert_eq!(labels, ["ita · Completi", "eng"]);
        let text = String::from_utf8(file.subtitles[1].read().unwrap()).unwrap();
        assert!(
            text.starts_with("WEBVTT") && text.contains("Perché sì"),
            "{text}"
        );

        let extracted = ffmpeg::base_dir().join(&file.token);
        assert!(extracted.is_dir());
        drop(file);
        assert!(!extracted.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
