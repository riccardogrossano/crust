use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    pin::Pin,
    sync::{
        Arc, Weak,
        atomic::{AtomicU64, Ordering},
    },
    task::{Context, Poll},
    time::{Duration, Instant},
};

use librqbit::{
    AddTorrent, AddTorrentOptions, AddTorrentResponse, Api, DhtSessionConfig, ListOnlyResponse,
    Magnet, ManagedTorrent, Session, SessionOptions,
};
use serde::Serialize;
use tauri::State;
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncSeekExt, ReadBuf},
    sync::Mutex,
    time::timeout,
};

use crate::{ffmpeg, language::t, media::Shared};

/// What the page puts before the address of a file inside a torrent, in place of a path.
const PREFIX: &str = "torrent:";
const PATIENCE: Duration = Duration::from_secs(60);
const SENDING: Duration = Duration::from_secs(5);
/// Read before telling the TV to start. The end too, where many videos keep their index.
const EDGE: u64 = 4 << 20;
/// Kept ready after the point the TV is reading, unless the user wants the whole file.
const AHEAD: u64 = 300 << 20;

/// The torrents opened since the queue last had some.
#[derive(Default)]
pub struct Torrents(Mutex<Open>);

#[derive(Default)]
struct Open {
    session: Option<Arc<Session>>,
    /// By info hash.
    torrents: HashMap<String, Torrent>,
}

struct Torrent {
    list: ListOnlyResponse,
    /// Those of a magnet link, which the list does not include.
    trackers: Vec<String>,
    handle: Option<Arc<ManagedTorrent>>,
    /// Download the whole file, not only what is about to be watched.
    whole: bool,
    /// The file opened last.
    index: Option<usize>,
    senders: Arc<Senders>,
}

/// Who is sending, by address: the bytes received so far, and when they last grew.
#[derive(Default)]
struct Senders(std::sync::Mutex<HashMap<String, (u64, Option<Instant>)>>);

impl Senders {
    /// How many sent something in the last seconds. Being connected is not enough.
    fn count(&self, received: impl Iterator<Item = (String, u64)>, now: Instant) -> usize {
        let mut known = self.0.lock().unwrap();
        for (address, bytes) in received {
            let (before, last) = known.entry(address).or_default();
            if bytes > *before {
                *last = Some(now);
            }
            *before = bytes;
        }
        let recent = |last: &Option<Instant>| last.is_some_and(|last| now - last < SENDING);
        known.values().filter(|(_, last)| recent(last)).count()
    }

    fn of(&self, torrent: &ManagedTorrent) -> usize {
        let Some(live) = torrent.live() else { return 0 };
        let peers = live.per_peer_stats_snapshot(Default::default()).peers;
        let received = peers
            .into_iter()
            .map(|(address, peer)| (address, peer.counters.fetched_bytes));
        self.count(received, Instant::now())
    }
}

/// One file of a torrent, readable while it is being downloaded.
#[derive(Clone)]
pub struct Download {
    session: Arc<Session>,
    handle: Arc<ManagedTorrent>,
    index: usize,
    senders: Arc<Senders>,
    pub path: PathBuf,
    pub size: u64,
    /// The byte the TV has reached.
    position: Arc<AtomicU64>,
}

/// What the TV reads, keeping track of how far it got.
pub struct Reader<S> {
    stream: S,
    next: u64,
    position: Arc<AtomicU64>,
}

impl<S: AsyncRead + Unpin> AsyncRead for Reader<S> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let before = buffer.filled().len();
        let result = Pin::new(&mut self.stream).poll_read(context, buffer);
        self.next += (buffer.filled().len() - before) as u64;
        // Also while it waits, to get first what is missing here.
        self.position.store(self.next, Ordering::Relaxed);
        result
    }
}

#[derive(Serialize)]
pub struct TorrentFile {
    path: String,
    size: u64,
}

#[derive(Serialize)]
pub struct Progress {
    /// From 0 to 1.
    done: f64,
    /// In bytes per second.
    speed: f64,
    /// How many are sending now.
    senders: usize,
    /// The parts that are here, as fractions of the file, in order.
    parts: Vec<(f64, f64)>,
    /// Whether the rest is on its way too, not only what is being watched.
    whole: bool,
}

impl Download {
    fn downloaded(&self) -> u64 {
        let files = self.handle.stats().file_progress;
        files.get(self.index).copied().unwrap_or(0)
    }

    pub fn is_complete(&self) -> bool {
        self.downloaded() >= self.size
    }

    /// Waits for the pieces that are missing, which are then downloaded first.
    pub async fn read_from(
        &self,
        start: u64,
    ) -> Result<Reader<impl AsyncRead + Send + Unpin + 'static>, String> {
        Ok(Reader {
            stream: self.stream_from(start).await?,
            next: start,
            position: self.position.clone(),
        })
    }

    async fn stream_from(
        &self,
        start: u64,
    ) -> Result<impl AsyncRead + Send + Unpin + 'static, String> {
        let stream = self.handle.clone().stream(self.index).await;
        let mut stream = stream.map_err(failed)?;
        stream
            .seek(std::io::SeekFrom::Start(start))
            .await
            .map_err(failed)?;
        Ok(stream)
    }

    fn follow(&self) -> impl Future<Output = ()> + Send + 'static {
        let own = Self {
            position: Default::default(),
            ..self.clone()
        };
        stay_ahead(own, Arc::downgrade(&self.position))
    }

    async fn wait_for_start(&self) -> Result<(), String> {
        let tail = self.size.saturating_sub(EDGE);
        for start in [0, tail] {
            let mut part = self.stream_from(start).await?.take(EDGE);
            tokio::io::copy(&mut part, &mut tokio::io::sink())
                .await
                .map_err(failed)?;
        }
        Ok(())
    }

    /// The bytes already here.
    fn parts(&self) -> Vec<(u64, u64)> {
        let api = Api::new(self.session.clone(), None);
        let pieces = api.api_dump_haves(self.handle.id().into());
        let file = self.handle.with_metadata(|metadata| {
            let length = metadata.info.lengths().default_piece_length();
            let file = metadata.file_infos.get(self.index)?;
            Some((file.piece_range_usize(), file.offset_in_torrent, length))
        });
        let (Ok((pieces, _)), Ok(Some((range, offset, length)))) = (pieces, file) else {
            return Vec::new();
        };
        let here = range.filter(|piece| pieces.get(*piece).is_some_and(|here| *here));
        join(here, length.into(), offset, self.size)
    }

    fn progress(&self) -> Progress {
        let live = self.handle.stats().live;
        let fraction = |byte| byte as f64 / self.size.max(1) as f64;
        Progress {
            done: self.downloaded() as f64 / self.size.max(1) as f64,
            speed: live
                .as_ref()
                .map_or(0.0, |live| live.download_speed.mbps * f64::from(1 << 20)),
            senders: self.senders.of(&self.handle),
            parts: self
                .parts()
                .into_iter()
                .map(|(start, end)| (fraction(start), fraction(end)))
                .collect(),
            whole: self
                .handle
                .only_files()
                .is_some_and(|files| files.contains(&self.index)),
        }
    }
}

fn files(hash: &str, list: &ListOnlyResponse) -> Vec<TorrentFile> {
    let files = list.info.iter_file_details().enumerate();
    files
        .map(|(index, file)| {
            let name = file.filename.to_vec().pop().unwrap_or_default();
            TorrentFile {
                path: format!("{PREFIX}{hash}/{index}/{name}"),
                size: file.len,
            }
        })
        .collect()
}

/// Joins pieces that follow each other. The first and the last can go past the file.
fn join(
    pieces: impl Iterator<Item = usize>,
    length: u64,
    offset: u64,
    size: u64,
) -> Vec<(u64, u64)> {
    let mut parts: Vec<(u64, u64)> = Vec::new();
    for piece in pieces {
        let start = (piece as u64 * length).saturating_sub(offset);
        let end = ((piece as u64 + 1) * length)
            .saturating_sub(offset)
            .min(size);
        match parts.last_mut() {
            Some(last) if last.1 == start => last.1 = end,
            _ => parts.push((start, end)),
        }
    }
    parts
}

/// The first missing byte after `position`, unless enough is already here.
fn next_missing(parts: &[(u64, u64)], position: u64, size: u64) -> Option<u64> {
    let part = parts
        .iter()
        .find(|(start, end)| (*start..*end).contains(&position));
    let missing = part.map_or(position, |(_, end)| *end);
    (missing < size && missing - position < AHEAD).then_some(missing)
}

/// Downloads a little at a time, while the file is shared. The library gets only what someone
/// reads, and the 32 MB after that: here someone always reads where the first gap is.
/// Ends when nobody else holds `position`, so `download` must have its own.
async fn stay_ahead(download: Download, position: Weak<AtomicU64>) {
    while let Some(position) = position.upgrade() {
        let position = position.load(Ordering::Relaxed);
        let reader = match next_missing(&download.parts(), position, download.size) {
            Some(missing) => download.stream_from(missing).await.ok(),
            None => None,
        };
        tokio::time::sleep(Duration::from_millis(500)).await;
        drop(reader);
    }
}

fn failed(error: impl std::fmt::Display) -> String {
    format!("{}: {error:#}", t("torrentFailed"))
}

pub fn is_torrent(path: &Path) -> bool {
    path.to_str().is_some_and(|path| path.starts_with(PREFIX))
}

/// The info hash and the position of the file, from `torrent:hash/3/film.mkv`.
fn parse(path: &Path) -> Option<(&str, usize)> {
    let mut parts = path.to_str()?.strip_prefix(PREFIX)?.splitn(3, '/');
    Some((parts.next()?, parts.next()?.parse().ok()?))
}

/// Nothing is ever sent to the others: no uploads and no incoming connections.
async fn start_session() -> Result<Arc<Session>, String> {
    let options = SessionOptions {
        // Tests stay off the network.
        dht: (!cfg!(test)).then(|| DhtSessionConfig {
            persistence: None,
            ..Default::default()
        }),
        listen: None,
        disable_upload: true,
        disable_local_service_discovery: true,
        ..Default::default()
    };
    Session::new_with_opts(ffmpeg::base_dir(), options)
        .await
        .map_err(failed)
}

impl Torrents {
    async fn list(&self, source: &str) -> Result<Vec<TorrentFile>, String> {
        let source = source.trim();
        let (add, trackers) = if source.starts_with("magnet:") {
            let magnet = Magnet::parse(source).map_err(|_| t("torrentInvalid"))?;
            let known = magnet.as_id20().map(|id| id.as_string());
            let open = self.0.lock().await;
            if let Some((hash, torrent)) = known.and_then(|hash| open.torrents.get_key_value(&hash))
            {
                return Ok(files(hash, &torrent.list));
            }
            (AddTorrent::from_url(source), magnet.trackers)
        } else {
            let file = tokio::fs::read(source).await;
            let file = file.map_err(|_| t("torrentInvalid"))?;
            (AddTorrent::from_bytes(file), Vec::new())
        };
        let mut open = self.0.lock().await;
        let session = match &open.session {
            Some(session) => session.clone(),
            None => open.session.insert(start_session().await?).clone(),
        };
        // Looking for a magnet link takes long, and must not keep other files waiting.
        drop(open);
        let options = AddTorrentOptions {
            list_only: true,
            ..Default::default()
        };
        let added = session.add_torrent(add, Some(options));
        let added = added.await.map_err(failed)?;
        let AddTorrentResponse::ListOnly(list) = added else {
            return Err(t("torrentInvalid").into());
        };
        let hash = list.info_hash.as_string();
        let files = files(&hash, &list);
        let mut open = self.0.lock().await;
        open.torrents.entry(hash).or_insert(Torrent {
            list,
            trackers,
            handle: None,
            whole: false,
            index: None,
            senders: Default::default(),
        });
        Ok(files)
    }

    /// Downloads one file and returns it as soon as it can be played. All the others stop.
    pub async fn download(&self, path: &Path) -> Result<Download, String> {
        let (hash, index) = parse(path).ok_or(t("fileNotFound"))?;
        let mut open = self.0.lock().await;
        let session = open.session.clone().ok_or(t("fileNotFound"))?;
        pause(&session, &open, Some(hash)).await?;
        let torrent = open.torrents.get_mut(hash).ok_or(t("fileNotFound"))?;
        let dir = ffmpeg::base_dir().join(format!("torrent-{hash}"));
        let files = torrent.list.info.iter_file_details();
        let (name, size) = files
            .map(|file| (file.filename.to_pathbuf(), file.len))
            .nth(index)
            .ok_or(t("fileNotFound"))?;
        // Without any file the library downloads only what is being read.
        let selected = torrent.whole.then_some(index);
        torrent.index = Some(index);
        let handle = match &torrent.handle {
            Some(handle) => {
                session
                    .update_only_files(handle, &selected.into_iter().collect())
                    .await
                    .map_err(failed)?;
                if handle.is_paused() {
                    session.unpause(handle).await.map_err(failed)?;
                }
                handle.clone()
            }
            None => {
                ffmpeg::require_space(size, &dir).map_err(|e| e.to_string())?;
                let options = AddTorrentOptions {
                    only_files: Some(selected.into_iter().collect()),
                    output_folder: Some(dir.to_string_lossy().into_owned()),
                    initial_peers: Some(torrent.list.seen_peers.clone()),
                    trackers: Some(torrent.trackers.clone()),
                    overwrite: true,
                    ..Default::default()
                };
                let bytes = torrent.list.torrent_bytes.clone();
                let added = session.add_torrent(AddTorrent::from_bytes(bytes), Some(options));
                let added = added.await.map_err(failed)?;
                let handle = added.into_handle().ok_or(t("torrentInvalid"))?;
                torrent.handle.insert(handle).clone()
            }
        };
        let senders = torrent.senders.clone();
        drop(open);
        let download = Download {
            senders,
            session,
            handle,
            index,
            path: dir.join(name),
            size,
            position: Default::default(),
        };
        timeout(PATIENCE, download.wait_for_start())
            .await
            .map_err(|_| t("torrentSlow"))??;
        // Also for a whole file: the user may change their mind.
        if !download.is_complete() {
            tokio::spawn(download.follow());
        }
        Ok(download)
    }

    async fn senders(&self, path: &Path) -> usize {
        let open = self.0.lock().await;
        let torrent = parse(path).and_then(|(hash, _)| open.torrents.get(hash));
        torrent
            .and_then(|torrent| Some(torrent.senders.of(torrent.handle.as_ref()?)))
            .unwrap_or(0)
    }

    async fn set_whole(&self, path: &Path, whole: bool) -> Result<(), String> {
        let (hash, _) = parse(path).ok_or(t("fileNotFound"))?;
        let open = &mut *self.0.lock().await;
        let torrent = open.torrents.get_mut(hash).ok_or(t("fileNotFound"))?;
        torrent.whole = whole;
        // Already downloading: changes at once.
        if let (Some(session), Some(handle), Some(index)) =
            (&open.session, &torrent.handle, torrent.index)
        {
            handle.wait_until_initialized().await.map_err(failed)?;
            let selected = whole.then_some(index).into_iter().collect();
            session
                .update_only_files(handle, &selected)
                .await
                .map_err(failed)?;
        }
        Ok(())
    }

    pub async fn pause_all(&self) -> Result<(), String> {
        let open = self.0.lock().await;
        match &open.session {
            Some(session) => pause(session, &open, None).await,
            None => Ok(()),
        }
    }

    /// Leaves the network and deletes the files.
    pub async fn close(&self) {
        let mut open = self.0.lock().await;
        let Open { session, torrents } = std::mem::take(&mut *open);
        let Some(session) = session else { return };
        for handle in torrents.into_values().filter_map(|torrent| torrent.handle) {
            let dir = handle.output_folder().to_path_buf();
            if let Err(error) = session.delete(handle.id().into(), true).await {
                eprintln!("Cannot delete a torrent: {error:#}");
            }
            let _ = tokio::fs::remove_dir_all(dir).await;
        }
        session.stop().await;
    }
}

async fn pause(session: &Arc<Session>, open: &Open, except: Option<&str>) -> Result<(), String> {
    for (hash, torrent) in &open.torrents {
        if let Some(handle) = &torrent.handle
            && Some(hash.as_str()) != except
            && !handle.is_paused()
        {
            session.pause(handle).await.map_err(failed)?;
        }
    }
    Ok(())
}

/// The files inside a magnet link or a `.torrent` file.
#[tauri::command]
pub async fn list_torrent(
    source: String,
    torrents: State<'_, Torrents>,
) -> Result<Vec<TorrentFile>, String> {
    // All of it, or the page could wait forever.
    timeout(PATIENCE, torrents.list(&source))
        .await
        .map_err(|_| t("torrentSlow"))?
}

/// Whether to download whole files from the torrent of `path`, or only what is being watched.
#[tauri::command]
pub async fn set_whole_torrent(
    path: PathBuf,
    whole: bool,
    torrents: State<'_, Torrents>,
) -> Result<(), String> {
    torrents.set_whole(&path, whole).await
}

/// How many are sending the file `path`, which is not shared until it can be played.
#[tauri::command]
pub async fn torrent_senders(
    path: PathBuf,
    torrents: State<'_, Torrents>,
) -> Result<usize, String> {
    Ok(torrents.senders(&path).await)
}

/// How the download of the shared file goes, if it comes from a torrent.
#[tauri::command]
pub fn torrent_progress(shared: State<Shared>) -> Option<Progress> {
    let shared = shared.lock().unwrap();
    Some(shared.as_ref()?.download.as_ref()?.progress())
}

#[tauri::command]
pub async fn close_torrents(
    shared: State<'_, Shared>,
    torrents: State<'_, Torrents>,
) -> Result<(), String> {
    shared
        .lock()
        .unwrap()
        .take_if(|file| file.download.is_some());
    torrents.close().await;
    Ok(())
}

#[cfg(test)]
mod tests;
