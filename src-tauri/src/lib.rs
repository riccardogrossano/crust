mod awake;
mod chromecast;
mod device;
mod dlna;
mod ffmpeg;
mod language;
mod media;
mod menu;
mod restart;
mod torrent;
mod update;

use std::{
    net::Ipv4Addr,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use awake::Awake;
use device::{Action, Device, Devices, Playback, Protocol, no_answer};
use ffmpeg::Preparing;
use language::t;
use media::{Shared, SharedFile};
use serde::Serialize;
use tauri::{
    Manager, RunEvent, State, async_runtime,
    ipc::{Channel, Response},
};
use tauri_plugin_window_state::StateFlags;
use torrent::Torrents;

const TIMEOUT: Duration = Duration::from_secs(20);

struct MediaPort(u16);

/// The device in use and the token of what it plays, to stop it when the app closes.
#[derive(Default)]
struct Casting(Mutex<Option<(Device, String)>>);

#[derive(Serialize)]
struct MediaInfo {
    name: String,
    mime: String,
    url: String,
    /// In seconds, or 0 when unknown.
    duration: f32,
    subtitles: Vec<String>,
    audio: Vec<String>,
    /// The audio track of the copy in use, if any.
    prepared: Option<usize>,
    /// Whether that copy is in stereo, so that TVs can change its speed.
    stereo: bool,
    /// Until it is complete, what is inside is unknown.
    downloading: bool,
}

impl MediaInfo {
    fn new(file: &SharedFile, port: u16) -> Result<Self, String> {
        Ok(Self {
            name: file.name(),
            mime: file.mime.clone(),
            // shortcut: AirPlay uses the default route's address; with a full-tunnel VPN the TV cannot reach it
            url: file.url(port, Ipv4Addr::new(8, 8, 8, 8).into())?,
            duration: file.duration,
            subtitles: labels(file),
            audio: file.audio.iter().map(|track| track.label()).collect(),
            prepared: file.prepared.as_ref().map(|(track, _)| *track),
            stereo: file.prepared.as_ref().is_some_and(|(_, copy)| copy.stereo),
            downloading: file.partial,
        })
    }
}

fn labels(file: &SharedFile) -> Vec<String> {
    file.subtitles.iter().map(|s| s.label.clone()).collect()
}

/// Runs a blocking exchange with a device, giving up when the device stops answering.
/// The blocked thread cannot be killed, so `task` gets the deadline after which it must not act.
async fn with_timeout<T: Send + 'static>(
    task: impl FnOnce(Instant) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let deadline = Instant::now() + TIMEOUT;
    tokio::time::timeout(
        TIMEOUT,
        async_runtime::spawn_blocking(move || task(deadline)),
    )
    .await
    .map_err(|_| no_answer())?
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn devices(devices: State<Devices>) -> Vec<Device> {
    let mut devices: Vec<_> = devices.lock().unwrap().values().cloned().collect();
    devices.sort_by(|a, b| (&a.protocol, &a.name).cmp(&(&b.protocol, &b.name)));
    devices
}

#[tauri::command]
async fn share_file(
    path: PathBuf,
    shared: State<'_, Shared>,
    port: State<'_, MediaPort>,
    preparing: State<'_, Arc<Preparing>>,
    torrents: State<'_, Torrents>,
) -> Result<MediaInfo, String> {
    preparing.cancel();
    let download = if torrent::is_torrent(&path) {
        Some(torrents.download(&path).await?)
    } else {
        torrents.pause_all().await?;
        None
    };
    // It waits for FFmpeg to read the file.
    let open = move || match download {
        Some(download) => SharedFile::downloaded(download),
        None => SharedFile::new(path),
    };
    let mut file = async_runtime::spawn_blocking(open)
        .await
        .map_err(|e| e.to_string())??;
    let mut shared = shared.lock().unwrap();
    // The same download, now complete. A TV may be playing it: the address stays the same, and so
    // do the positions of the subtitles it already knows.
    if let Some(old) = shared.as_ref()
        && old.partial
        && !file.partial
        && old.path == file.path
    {
        file.token = old.token.clone();
        let found = std::mem::replace(&mut file.subtitles, old.subtitles.clone());
        file.subtitles.extend(found);
    }
    let info = MediaInfo::new(&file, port.0)?;
    *shared = Some(file);
    Ok(info)
}

/// The files that no longer exist. One that cannot be checked is not reported.
#[tauri::command(async)]
fn missing_files(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    let missing = |path: &PathBuf| matches!(path.try_exists(), Ok(false));
    paths.into_iter().filter(missing).collect()
}

/// Adds subtitles to the shared file and returns the labels of all of them.
#[tauri::command]
fn add_subtitle(path: PathBuf, shared: State<Shared>) -> Result<Vec<String>, String> {
    let mut shared = shared.lock().unwrap();
    let file = shared.as_mut().ok_or(t("chooseFileFirst"))?;
    file.add_subtitle(path)?;
    Ok(labels(file))
}

/// Switches to a copy with one audio track, or back to the original without `track`.
/// Returns None when cancelled, also by choosing another file.
#[tauri::command]
async fn prepare_audio(
    track: Option<usize>,
    stereo: bool,
    on_progress: Channel<f32>,
    shared: State<'_, Shared>,
    port: State<'_, MediaPort>,
    preparing: State<'_, Arc<Preparing>>,
) -> Result<Option<MediaInfo>, String> {
    let file = shared.lock().unwrap().clone().ok_or(t("chooseFileFirst"))?;
    let token = file.token.clone();
    let preparing = preparing.inner().clone();
    let task = move || {
        let Some(index) = track else {
            return Ok(Some(file.with_prepared(None)));
        };
        let audio = file.audio.get(index).ok_or(t("noAudioTrack"))?;
        let name = format!("{}-{index}", file.token);
        let prepared = preparing.run(
            &file.path,
            audio,
            stereo,
            file.duration,
            &name,
            |progress| {
                // The window may be gone.
                let _ = on_progress.send(progress);
            },
        )?;
        Ok::<_, String>(prepared.map(|copy| file.with_prepared(Some((index, Arc::new(copy))))))
    };
    let prepared = async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| e.to_string())??;
    let mut shared = shared.lock().unwrap();
    match (prepared, shared.as_mut()) {
        (Some(mut file), Some(current)) if current.token == token => {
            // Some may have been added in the meantime.
            file.subtitles = current.subtitles.clone();
            let info = MediaInfo::new(&file, port.0)?;
            *current = file;
            Ok(Some(info))
        }
        _ => Ok(None),
    }
}

/// A frame of the shared video as JPEG, or nothing without FFmpeg.
#[tauri::command(async)]
fn thumbnail(time: f32, width: u32, shared: State<Shared>) -> Response {
    let file = shared.lock().unwrap().clone();
    let image = file
        .and_then(|file| ffmpeg::thumbnail(&file.path, time, width, file.downloading().is_some()));
    Response::new(image.unwrap_or_default())
}

#[tauri::command]
fn keep_awake(on: bool, awake: State<Awake>) {
    awake.set(on);
}

#[tauri::command]
fn cancel_prepare(preparing: State<Arc<Preparing>>) {
    preparing.cancel();
}

#[tauri::command]
async fn cast_load(
    device: Device,
    subtitle: Option<usize>,
    start: f32,
    shared: State<'_, Shared>,
    media_port: State<'_, MediaPort>,
    casting: State<'_, Casting>,
) -> Result<(), String> {
    let file = shared.lock().unwrap().clone().ok_or(t("chooseFileFirst"))?;
    let media_port = media_port.0;
    *casting.0.lock().unwrap() = Some((device.clone(), file.token.clone()));
    with_timeout(move |deadline| match device.protocol {
        Protocol::Chromecast { ip, port, .. } => {
            let url = file.url(media_port, ip)?;
            if start == 0.0 || file.downloading().is_none() {
                return chromecast::load(ip, port, &file, url, subtitle, start, deadline);
            }
            // The TV answers only when it has the data, and after 10 seconds it hangs up. The
            // beginning is already here, and it waits longer for a jump.
            chromecast::load(ip, port, &file, url, subtitle, 0.0, deadline)?;
            chromecast::control(ip, port, Action::Seek(start), deadline).map(drop)
        }
        Protocol::Dlna {
            ip, av_transport, ..
        } => {
            let url = file.url(media_port, ip)?;
            dlna::load(&av_transport, &file, &url, start, deadline)
        }
    })
    .await
}

#[tauri::command]
async fn cast_status(
    device: Device,
    casting: State<'_, Casting>,
) -> Result<Option<Playback>, String> {
    let token = casting.0.lock().unwrap().as_ref().map(|c| c.1.clone());
    with_timeout(move |_| match device.protocol {
        Protocol::Chromecast { ip, port, .. } => chromecast::status(ip, port),
        Protocol::Dlna {
            av_transport,
            rendering_control,
            ..
        } => dlna::status(
            &av_transport,
            &rendering_control,
            &token.unwrap_or_default(),
        ),
    })
    .await
}

#[tauri::command]
async fn cast_control(
    device: Device,
    action: Action,
    casting: State<'_, Casting>,
) -> Result<bool, String> {
    let stop = matches!(action, Action::Stop);
    let applied = with_timeout(move |deadline| match device.protocol {
        Protocol::Chromecast { ip, port, .. } => chromecast::control(ip, port, action, deadline),
        Protocol::Dlna {
            av_transport,
            rendering_control,
            ..
        } => dlna::control(&av_transport, &rendering_control, action, deadline),
    })
    .await?;
    if stop {
        casting.0.lock().unwrap().take();
    }
    Ok(applied)
}

/// The TV downloads the media from this app, so it cannot go on without it.
fn stop_casting(casting: &Casting) {
    let Some((device, token)) = casting.0.lock().unwrap().take() else {
        return;
    };
    let (done, wait) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = match device.protocol {
            Protocol::Chromecast { ip, port, .. } => chromecast::stop_ours(ip, port, &token),
            Protocol::Dlna { av_transport, .. } => dlna::stop_ours(&av_transport, &token),
        };
        let _ = done.send(());
    });
    // The app must close even if the TV does not answer.
    let _ = wait.recv_timeout(Duration::from_secs(4));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            // The size of the last time. Not the position, which may be on a screen that is gone.
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::MAXIMIZED)
                .build(),
        )
        .setup(|app| {
            language::load(app.handle());
            menu::create(app.handle())?;
            app.on_menu_event(menu::choose);
            ffmpeg::clean();
            app.manage(Casting::default());
            app.manage(Awake::default());
            app.manage(Torrents::default());
            app.manage(update::Found::default());
            app.manage(Arc::new(Preparing::default()));
            let shared = Shared::default();
            let listener =
                async_runtime::block_on(tokio::net::TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)))?;
            app.manage(MediaPort(listener.local_addr()?.port()));
            app.manage(shared.clone());
            async_runtime::spawn(axum::serve(listener, media::router(shared)).into_future());

            let devices = Devices::default();
            chromecast::discover(devices.clone())?;
            dlna::discover(devices.clone());
            app.manage(devices);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            devices,
            share_file,
            torrent::list_torrent,
            torrent::set_whole_torrent,
            torrent::torrent_progress,
            torrent::torrent_senders,
            torrent::close_torrents,
            missing_files,
            add_subtitle,
            prepare_audio,
            thumbnail,
            cancel_prepare,
            keep_awake,
            menu::enable_playback_menu,
            language::language,
            language::set_language,
            cast_load,
            cast_status,
            cast_control,
            update::check_update,
            update::install_update
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                stop_casting(&app.state::<Casting>());
                app.state::<Arc<Preparing>>().cancel();
                // Stops the extraction of subtitles, since nothing is dropped at exit.
                app.state::<Shared>().lock().unwrap().take();
                // Windows does not delete open files. The app must close anyway.
                let _ = async_runtime::block_on(async {
                    tokio::time::timeout(Duration::from_secs(3), app.state::<Torrents>().close())
                        .await
                });
                ffmpeg::clean();
            }
        });
}
