use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use mdns_sd::{ServiceDaemon, ServiceEvent};
use rust_cast::{
    CastDevice,
    channels::{
        media::{
            GenericMediaMetadata, IdleReason, Media, Metadata, PlayerState, StatusEntry, StreamType,
        },
        receiver::{Application, CastDeviceApp},
    },
};
use serde::{Deserialize, Serialize};

const RECEIVER: &str = "receiver-0";
pub const NO_ANSWER: &str = "Il dispositivo non risponde";

#[derive(Clone, Serialize)]
pub struct Device {
    id: String,
    name: String,
    ip: IpAddr,
    port: u16,
}

pub type Devices = Arc<Mutex<HashMap<String, Device>>>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Play,
    Pause,
    Seek(f32),
    Stop,
}

#[derive(Serialize)]
pub struct Playback {
    paused: bool,
    time: f32,
    duration: Option<f32>,
}

/// Keeps `devices` up to date for as long as the app runs.
pub fn discover(devices: Devices) -> mdns_sd::Result<()> {
    let daemon = ServiceDaemon::new()?;
    std::thread::spawn(move || {
        // Browsing again resets mdns-sd's growing retry delay (up to an hour), so TVs show up
        // soon after the user grants local network access or changes network.
        while let Ok(events) = daemon.browse("_googlecast._tcp.local.") {
            let restart = Instant::now() + Duration::from_secs(10);
            while let Ok(event) =
                events.recv_timeout(restart.saturating_duration_since(Instant::now()))
            {
                update(&devices, event);
            }
        }
    });
    Ok(())
}

fn update(devices: &Devices, event: ServiceEvent) {
    match event {
        ServiceEvent::ServiceResolved(service) => {
            let Some(ip) = service.get_addresses_v4().into_iter().next() else {
                return;
            };
            let id = service.get_fullname().to_string();
            let name = service
                .get_property_val_str("fn")
                .unwrap_or(&id)
                .to_string();
            let device = Device {
                id: id.clone(),
                name,
                ip: ip.into(),
                port: service.get_port(),
            };
            devices.lock().unwrap().insert(id, device);
        }
        ServiceEvent::ServiceRemoved(_, id) => {
            devices.lock().unwrap().remove(&id);
        }
        _ => {}
    }
}

// shortcut: a new connection per command, so no heartbeat is needed; keep one open if polling proves heavy
fn connect(ip: IpAddr, port: u16) -> Result<CastDevice<'static>, String> {
    // Cast devices use self-signed certificates, so there is no host name to verify.
    let device =
        CastDevice::connect_without_host_verification(ip.to_string(), port).map_err(text)?;
    device.connection.connect(RECEIVER).map_err(text)?;
    Ok(device)
}

fn text(error: rust_cast::errors::Error) -> String {
    format!("Errore Chromecast: {error}")
}

fn check(deadline: Instant) -> Result<(), String> {
    if Instant::now() < deadline {
        Ok(())
    } else {
        Err(NO_ANSWER.into())
    }
}

pub fn load(
    ip: IpAddr,
    port: u16,
    url: String,
    mime: String,
    title: String,
    deadline: Instant,
) -> Result<(), String> {
    let device = connect(ip, port)?;
    let app = device
        .receiver
        .launch_app(&CastDeviceApp::DefaultMediaReceiver)
        .map_err(text)?;
    device
        .connection
        .connect(app.transport_id.as_str())
        .map_err(text)?;
    let media = Media {
        content_id: url,
        stream_type: if mime.starts_with("image/") {
            StreamType::None
        } else {
            StreamType::Buffered
        },
        content_type: mime,
        metadata: Some(Metadata::Generic(GenericMediaMetadata {
            title: Some(title),
            ..Default::default()
        })),
        duration: None,
    };
    check(deadline)?;
    let status = device
        .media
        .load(app.transport_id.as_str(), app.session_id.as_str(), &media)
        .map_err(|e| {
            format!("La TV non riesce a riprodurre il file: formato non supportato o computer non raggiungibile ({e})")
        })?;
    // The user was already told it failed. Stop only this media: a retry may be playing by now.
    check(deadline).inspect_err(|_| {
        if let Some(entry) = status.entries.first() {
            let _ = device
                .media
                .stop(app.transport_id.as_str(), entry.media_session_id);
        }
    })
}

/// The media our receiver app is showing, if it is still the one on screen.
fn session(device: &CastDevice) -> Result<Option<(Application, Option<StatusEntry>)>, String> {
    let receiver_id = CastDeviceApp::DefaultMediaReceiver.to_string();
    let status = device.receiver.get_status().map_err(text)?;
    let Some(app) = status
        .applications
        .into_iter()
        .find(|app| app.app_id == receiver_id)
    else {
        return Ok(None);
    };
    device
        .connection
        .connect(app.transport_id.as_str())
        .map_err(text)?;
    let entry = device
        .media
        .get_status(app.transport_id.as_str(), None)
        .map_err(text)?
        .entries
        .into_iter()
        .next();
    Ok(Some((app, entry)))
}

pub fn status(ip: IpAddr, port: u16) -> Result<Option<Playback>, String> {
    let Some((_, Some(entry))) = session(&connect(ip, port)?)? else {
        return Ok(None);
    };
    if let PlayerState::Idle = entry.player_state {
        return match entry.idle_reason {
            Some(IdleReason::Error) => Err("La TV non riesce a riprodurre questo file".into()),
            _ => Ok(None),
        };
    }
    Ok(Some(Playback {
        paused: matches!(entry.player_state, PlayerState::Paused),
        time: entry.current_time.unwrap_or(0.0),
        duration: entry.media.and_then(|media| media.duration),
    }))
}

pub fn control(ip: IpAddr, port: u16, action: Action, deadline: Instant) -> Result<(), String> {
    let device = connect(ip, port)?;
    let Some((app, entry)) = session(&device)? else {
        return Ok(());
    };
    check(deadline)?;
    let to = app.transport_id.as_str();
    match (action, entry) {
        (Action::Stop, _) => device.receiver.stop_app(app.session_id.as_str()),
        (Action::Play, Some(e)) => device.media.play(to, e.media_session_id).map(drop),
        (Action::Pause, Some(e)) => device.media.pause(to, e.media_session_id).map(drop),
        (Action::Seek(time), Some(e)) => device
            .media
            .seek(to, e.media_session_id, Some(time), None)
            .map(drop),
        (_, None) => Ok(()),
    }
    .map_err(text)
}
