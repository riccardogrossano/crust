use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use librqbit::{
    AddTorrent, AddTorrentOptions, AddTorrentResponse, DhtSessionConfig, ListOnlyResponse, Magnet,
    ManagedTorrent, Session, SessionOptions,
};
use serde::Serialize;
use tauri::State;
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncSeek, AsyncSeekExt},
    sync::Mutex,
    time::timeout,
};

use crate::{ffmpeg, language::t, media::Shared};

/// What the page puts before the address of a file inside a torrent, in place of a path.
const PREFIX: &str = "torrent:";
const PATIENCE: Duration = Duration::from_secs(60);
/// Read before telling the TV to start. The end too, where many videos keep their index.
const EDGE: u64 = 4 << 20;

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
}

/// One file of a torrent, readable while it is being downloaded.
#[derive(Clone)]
pub struct Download {
    handle: Arc<ManagedTorrent>,
    index: usize,
    pub path: PathBuf,
    pub size: u64,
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
    peers: usize,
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
    ) -> Result<impl AsyncRead + AsyncSeek + Send + Unpin + 'static, String> {
        let stream = self.handle.clone().stream(self.index).await;
        let mut stream = stream.map_err(failed)?;
        stream
            .seek(std::io::SeekFrom::Start(start))
            .await
            .map_err(failed)?;
        Ok(stream)
    }

    async fn wait_for_start(&self) -> Result<(), String> {
        let tail = self.size.saturating_sub(EDGE);
        for start in [0, tail] {
            let mut part = self.read_from(start).await?.take(EDGE);
            tokio::io::copy(&mut part, &mut tokio::io::sink())
                .await
                .map_err(failed)?;
        }
        Ok(())
    }

    fn progress(&self) -> Progress {
        let live = self.handle.stats().live;
        Progress {
            done: self.downloaded() as f64 / self.size.max(1) as f64,
            speed: live
                .as_ref()
                .map_or(0.0, |live| live.download_speed.mbps * f64::from(1 << 20)),
            peers: live.map_or(0, |live| live.snapshot.peer_stats.live as usize),
        }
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
        let added = timeout(PATIENCE, session.add_torrent(add, Some(options)))
            .await
            .map_err(|_| t("torrentSlow"))?
            .map_err(failed)?;
        let AddTorrentResponse::ListOnly(list) = added else {
            return Err(t("torrentInvalid").into());
        };
        let hash = list.info_hash.as_string();
        let files = list.info.iter_file_details().enumerate();
        let files = files
            .map(|(index, file)| {
                let name = file.filename.to_vec().pop().unwrap_or_default();
                TorrentFile {
                    path: format!("{PREFIX}{hash}/{index}/{name}"),
                    size: file.len,
                }
            })
            .collect();
        let mut open = self.0.lock().await;
        open.torrents.entry(hash).or_insert(Torrent {
            list,
            trackers,
            handle: None,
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
        let handle = match &torrent.handle {
            Some(handle) => {
                session
                    .update_only_files(handle, &[index].into())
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
                    only_files: Some(vec![index]),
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
        drop(open);
        let download = Download {
            handle,
            index,
            path: dir.join(name),
            size,
        };
        timeout(PATIENCE, download.wait_for_start())
            .await
            .map_err(|_| t("torrentSlow"))??;
        Ok(download)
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
    torrents.list(&source).await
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
