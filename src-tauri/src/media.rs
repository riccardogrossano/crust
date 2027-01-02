use std::{
    hash::{BuildHasher, RandomState},
    net::{IpAddr, UdpSocket},
    path::PathBuf,
    sync::{Arc, Mutex},
};

use axum::{
    Router,
    body::Body,
    extract::{Path, Request, State},
    http::{HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use tokio::io::AsyncReadExt;
use tokio_util::io::ReaderStream;
use tower_http::services::ServeFile;

use crate::{
    ffmpeg::{self, Job, Prepared, Track},
    language::t,
    torrent::Download,
};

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
    /// Where the file comes from, when it is not the user's.
    pub download: Option<Download>,
    /// Opened before it was complete, so what is inside is not listed here.
    pub partial: bool,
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
    Embedded(Arc<Job>, usize),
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
            return Err(t("fileNotFound").into());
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
            download: None,
            partial: false,
        })
    }

    /// A file of a torrent. What is inside is listed only when it is complete, but the duration is
    /// usually at the beginning or at the end, which are already here.
    pub fn downloaded(download: Download) -> Result<Self, String> {
        if download.is_complete() {
            let file = Self::new(download.path.clone())?;
            return Ok(Self {
                download: Some(download),
                ..file
            });
        }
        let mime = mime_of(&download.path);
        let duration = if mime.starts_with("video/") {
            ffmpeg::probe(&download.path).duration
        } else {
            0.0
        };
        Ok(Self {
            token: new_token(&download.path),
            mime,
            path: download.path.clone(),
            subtitles: Vec::new(),
            audio: Vec::new(),
            duration,
            prepared: None,
            download: Some(download),
            partial: true,
        })
    }

    /// The download to read from, until it is over.
    pub fn downloading(&self) -> Option<&Download> {
        let download = self.download.as_ref().filter(|_| self.prepared.is_none());
        download.filter(|download| !download.is_complete())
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
            return Err(t("chooseSubtitles").into());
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
        let ip = local_ip(reachable_from).map_err(|e| format!("{}: {e}", t("noNetwork")))?;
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
    let Some(extraction) = Job::subtitles(video, tracks, token).map(Arc::new) else {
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
            let response = match file.downloading() {
                Some(download) => {
                    let range = req.headers().get(header::RANGE);
                    let range =
                        range.and_then(|range| parse_range(range.to_str().ok()?, download.size));
                    let head = req.method() == Method::HEAD;
                    serve_download(download, &file.mime, range, head).await
                }
                None => ServeFile::new(file.served())
                    .try_call(req)
                    .await
                    .map(IntoResponse::into_response)
                    .map_err(|e| e.to_string()),
            };
            match response {
                Ok(response) => {
                    let mut response = with_cors(response);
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

/// Like `ServeFile`, for a file that is not complete yet.
async fn serve_download(
    download: &Download,
    mime: &str,
    range: Option<(u64, u64)>,
    head: bool,
) -> Result<Response, String> {
    let size = download.size;
    let (start, end) = range.unwrap_or((0, size));
    let response = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes");
    let response = if start >= size {
        response
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::CONTENT_RANGE, format!("bytes */{size}"))
            .body(Body::empty())
    } else {
        let response = response.header(header::CONTENT_LENGTH, end - start);
        let response = match range {
            Some(_) => response.status(StatusCode::PARTIAL_CONTENT).header(
                header::CONTENT_RANGE,
                format!("bytes {start}-{}/{size}", end - 1),
            ),
            None => response,
        };
        let body = if head {
            Body::empty()
        } else {
            let part = download.read_from(start).await?.take(end - start);
            Body::from_stream(ReaderStream::new(part))
        };
        response.body(body)
    };
    response.map_err(|e| e.to_string())
}

/// The first byte and the one after the last. None when it is not a single valid range, which
/// means the whole file.
fn parse_range(range: &str, size: u64) -> Option<(u64, u64)> {
    let (start, end) = range.trim().strip_prefix("bytes=")?.split_once('-')?;
    if start.is_empty() {
        return Some((size.saturating_sub(end.parse().ok()?), size));
    }
    let start = start.parse().ok()?;
    if end.is_empty() {
        return Some((start, size));
    }
    let end: u64 = end.parse().ok()?;
    (start <= end).then(|| (start, end.saturating_add(1).min(size)))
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
mod tests;
