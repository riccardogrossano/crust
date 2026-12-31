mod chromecast;
mod device;
mod dlna;
mod ffmpeg;
mod media;

use std::{
    net::Ipv4Addr,
    path::PathBuf,
    time::{Duration, Instant},
};

use device::{Action, Device, Devices, NO_ANSWER, Playback, Protocol};
use media::{Shared, SharedFile};
use serde::Serialize;
use tauri::{Manager, RunEvent, State, async_runtime};

const TIMEOUT: Duration = Duration::from_secs(20);

struct MediaPort(u16);

#[derive(Serialize)]
struct MediaInfo {
    name: String,
    mime: String,
    url: String,
    subtitles: Vec<String>,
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
    .map_err(|_| NO_ANSWER.to_string())?
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn devices(devices: State<Devices>) -> Vec<Device> {
    let mut devices: Vec<_> = devices.lock().unwrap().values().cloned().collect();
    devices.sort_by(|a, b| (&a.protocol, &a.name).cmp(&(&b.protocol, &b.name)));
    devices
}

// Off the main thread, because it waits for FFmpeg to read the file.
#[tauri::command(async)]
fn share_file(
    path: PathBuf,
    shared: State<Shared>,
    port: State<MediaPort>,
) -> Result<MediaInfo, String> {
    let file = SharedFile::new(path)?;
    // shortcut: AirPlay uses the default route's address; with a full-tunnel VPN the TV cannot reach it
    let url = file.url(port.0, Ipv4Addr::new(8, 8, 8, 8).into())?;
    let info = MediaInfo {
        name: file.name(),
        mime: file.mime.clone(),
        url,
        subtitles: labels(&file),
    };
    *shared.lock().unwrap() = Some(file);
    Ok(info)
}

/// Adds subtitles to the shared file and returns the labels of all of them.
#[tauri::command]
fn add_subtitle(path: PathBuf, shared: State<Shared>) -> Result<Vec<String>, String> {
    let mut shared = shared.lock().unwrap();
    let file = shared.as_mut().ok_or("Scegli prima un file")?;
    file.add_subtitle(path)?;
    Ok(labels(file))
}

#[tauri::command]
async fn cast_load(
    device: Device,
    subtitle: Option<usize>,
    shared: State<'_, Shared>,
    media_port: State<'_, MediaPort>,
) -> Result<(), String> {
    let file = shared
        .lock()
        .unwrap()
        .clone()
        .ok_or("Scegli prima un file")?;
    let media_port = media_port.0;
    with_timeout(move |deadline| match device.protocol {
        Protocol::Chromecast { ip, port } => {
            let url = file.url(media_port, ip)?;
            chromecast::load(ip, port, &file, url, subtitle, deadline)
        }
        Protocol::Dlna {
            ip, av_transport, ..
        } => dlna::load(&av_transport, &file, &file.url(media_port, ip)?, deadline),
    })
    .await
}

#[tauri::command]
async fn cast_status(
    device: Device,
    shared: State<'_, Shared>,
) -> Result<Option<Playback>, String> {
    let token = shared.lock().unwrap().as_ref().map(|f| f.token.clone());
    with_timeout(move |_| match device.protocol {
        Protocol::Chromecast { ip, port } => chromecast::status(ip, port),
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
async fn cast_control(device: Device, action: Action) -> Result<(), String> {
    with_timeout(move |deadline| match device.protocol {
        Protocol::Chromecast { ip, port } => chromecast::control(ip, port, action, deadline),
        Protocol::Dlna {
            av_transport,
            rendering_control,
            ..
        } => dlna::control(&av_transport, &rendering_control, action, deadline),
    })
    .await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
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
            add_subtitle,
            cast_load,
            cast_status,
            cast_control
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                // Deletes the extracted subtitles, since nothing is dropped at exit.
                app.state::<Shared>().lock().unwrap().take();
            }
        });
}
