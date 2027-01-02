use std::{
    fmt::Display,
    net::{IpAddr, TcpStream},
    rc::Rc,
    sync::Arc,
    time::{Duration, Instant},
};

use mdns_sd::{ServiceDaemon, ServiceEvent};
use rust_cast::{
    NoCertificateVerification,
    channels::{
        connection::ConnectionChannel,
        media::{
            IdleReason, MediaChannel, MediaResponse, PlayerState, Status, StatusEntry, StreamType,
        },
        receiver::{Application, CastDeviceApp, ReceiverChannel, Volume},
    },
    message_manager::MessageManager,
};
use rustls::{ClientConfig, ClientConnection, StreamOwned, crypto::aws_lc_rs::default_provider};
use serde_json::{Value, json};

use crate::{
    device::{Action, Device, Devices, Playback, Protocol, check},
    language::t,
    media::SharedFile,
};

const SENDER: &str = "sender-0";
const RECEIVER: &str = "receiver-0";

type Stream = StreamOwned<ClientConnection, TcpStream>;

/// Like `rust_cast::CastDevice`, which does not let us set up the connection.
struct CastDevice {
    messages: Rc<MessageManager<Stream>>,
    connection: ConnectionChannel<'static, Stream>,
    media: MediaChannel<'static, Stream>,
    receiver: ReceiverChannel<'static, Stream>,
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

/// The lowest bit of the announced capabilities means a screen. When in doubt, it is a TV.
fn is_speaker(capabilities: Option<&str>) -> bool {
    capabilities
        .and_then(|value| value.parse::<u32>().ok())
        .is_some_and(|bits| bits & 1 == 0)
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
                protocol: Protocol::Chromecast {
                    speaker: is_speaker(service.get_property_val_str("ca")),
                    ip: ip.into(),
                    port: service.get_port(),
                },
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
fn connect(ip: IpAddr, port: u16) -> Result<CastDevice, String> {
    let tcp = TcpStream::connect((ip, port)).map_err(text)?;
    // rust_cast sends each message in two small writes. Without this the second one waits for the
    // TV to acknowledge the first: about 100 ms per request instead of 20 on a Sony BRAVIA.
    tcp.set_nodelay(true).map_err(text)?;
    // Cast devices use self-signed certificates, so there is no host name to verify.
    let config = ClientConfig::builder_with_provider(Arc::new(default_provider()))
        .with_safe_default_protocol_versions()
        .map_err(text)?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(NoCertificateVerification))
        .with_no_client_auth();
    let tls = ClientConnection::new(Arc::new(config), ip.into()).map_err(text)?;
    let messages = Rc::new(MessageManager::new(StreamOwned::new(tls, tcp)));
    let device = CastDevice {
        connection: ConnectionChannel::new(SENDER, messages.clone()),
        media: MediaChannel::new(SENDER, messages.clone()),
        receiver: ReceiverChannel::new(SENDER, RECEIVER, messages.clone()),
        messages,
    };
    device.connection.connect(RECEIVER).map_err(text)?;
    Ok(device)
}

fn text(error: impl Display) -> String {
    format!("{}: {error}", t("chromecastError"))
}

/// Sends a media command that rust_cast does not offer and waits for the answer.
fn request(device: &CastDevice, mut message: Value) -> Result<Status, String> {
    // rust_cast counts its own requests from 1. One raw request per connection, so this is unique.
    const ID: u32 = 1_000_000;
    message["requestId"] = ID.into();
    device
        .receiver
        .broadcast_message("urn:x-cast:com.google.cast.media", &message)
        .map_err(text)?;
    loop {
        let message = device.messages.receive().map_err(text)?;
        if !device.media.can_handle(&message) {
            continue;
        }
        match device.media.parse(&message).map_err(text)? {
            MediaResponse::Status(status) if status.request_id == ID => return Ok(status),
            MediaResponse::LoadFailed(e) if e.request_id == ID => break,
            MediaResponse::LoadCancelled(e) if e.request_id == ID => break,
            MediaResponse::InvalidPlayerState(e) if e.request_id == ID => break,
            MediaResponse::InvalidRequest(e) if e.request_id == ID => break,
            _ => {}
        }
    }
    Err(t("refused").into())
}

fn active_tracks(subtitle: Option<usize>) -> Vec<usize> {
    // Track ids start from 1.
    subtitle.map(|index| index + 1).into_iter().collect()
}

pub fn load(
    ip: IpAddr,
    port: u16,
    file: &SharedFile,
    url: String,
    subtitle: Option<usize>,
    start: f32,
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
    let stream_type = if file.mime.starts_with("image/") {
        StreamType::None
    } else {
        StreamType::Buffered
    };
    check(deadline)?;
    let tracks: Vec<_> = file
        .subtitles
        .iter()
        .enumerate()
        .map(|(index, subtitle)| {
            json!({
                "trackId": index + 1,
                "type": "TEXT",
                "subtype": "SUBTITLES",
                "trackContentId": format!("{url}/{index}"),
                "trackContentType": "text/vtt",
                "name": subtitle.label,
                "language": subtitle.language,
            })
        })
        .collect();
    let status = request(
        &device,
        json!({
            "type": "LOAD",
            "sessionId": app.session_id,
            "autoplay": true,
            "currentTime": start,
            // Otherwise the TV keeps the speed of the previous file.
            "playbackRate": 1,
            "activeTrackIds": active_tracks(subtitle),
            "media": {
                "contentId": url,
                "contentType": file.mime,
                "streamType": stream_type.to_string(),
                // rust_cast cannot read the status the TV sends back when `images` is missing.
                "metadata": { "metadataType": 0, "title": file.name(), "images": [] },
                "tracks": tracks,
            },
        }),
    )
    .map_err(|e| format!("{} ({e})", t("loadFailed")))?;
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
fn session(
    device: &CastDevice,
) -> Result<Option<(Application, Option<StatusEntry>, Volume)>, String> {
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
    Ok(Some((app, entry, status.volume)))
}

pub fn status(ip: IpAddr, port: u16) -> Result<Option<Playback>, String> {
    match session(&connect(ip, port)?)? {
        Some((_, entry, volume)) => playback(entry, volume),
        None => Ok(None),
    }
}

fn playback(entry: Option<StatusEntry>, volume: Volume) -> Result<Option<Playback>, String> {
    // A finished media is reported as idle at first, then no longer listed.
    let finished = match &entry {
        None => true,
        Some(entry) => match (entry.player_state, entry.idle_reason) {
            (PlayerState::Idle, Some(IdleReason::Finished)) => true,
            (PlayerState::Idle, Some(IdleReason::Error)) => {
                return Err(t("cannotPlay").into());
            }
            (PlayerState::Idle, _) => return Ok(None),
            _ => false,
        },
    };
    Ok(Some(Playback {
        finished,
        paused: entry
            .as_ref()
            .is_some_and(|e| matches!(e.player_state, PlayerState::Paused)),
        // Some receivers report 0 while paused.
        speed: Some(
            entry
                .as_ref()
                .map(|e| e.playback_rate)
                .filter(|rate| *rate > 0.0)
                .unwrap_or(1.0),
        ),
        time: entry.as_ref().and_then(|e| e.current_time).unwrap_or(0.0),
        duration: entry.and_then(|e| e.media).and_then(|m| m.duration),
        volume: volume.level,
        muted: volume.muted.unwrap_or(false),
    }))
}

/// How fast the media really advances: with AC3 audio a Sony BRAVIA accepts a new speed, reports
/// it, and goes on at the normal one.
fn measure_speed(device: &CastDevice, to: &str) -> Result<f32, String> {
    let position = || -> Result<_, String> {
        let status = device.media.get_status(to, None).map_err(text)?;
        let time = status.entries.first().and_then(|e| e.current_time);
        Ok((time.unwrap_or(0.0), Instant::now()))
    };
    // The change takes a moment to settle.
    std::thread::sleep(Duration::from_secs(1));
    let (from, start) = position()?;
    std::thread::sleep(Duration::from_millis(2500));
    let (until, end) = position()?;
    Ok((until - from) / (end - start).as_secs_f32())
}

/// Whether the measured speed is closer to the wanted one than halfway from normal.
fn is_applied(wanted: f32, measured: f32) -> bool {
    (measured - wanted).abs() < (wanted - 1.0).abs() / 2.0
}

/// Closes the receiver app, unless it is showing something else than our media.
pub fn stop_ours(ip: IpAddr, port: u16, token: &str) -> Result<(), String> {
    let device = connect(ip, port)?;
    let Some((app, Some(entry), _)) = session(&device)? else {
        return Ok(());
    };
    if entry
        .media
        .is_some_and(|media| media.content_id.contains(token))
    {
        device
            .receiver
            .stop_app(app.session_id.as_str())
            .map_err(text)?;
    }
    Ok(())
}

/// Returns false when the TV cannot change the speed of this media.
pub fn control(ip: IpAddr, port: u16, action: Action, deadline: Instant) -> Result<bool, String> {
    let device = connect(ip, port)?;
    let Some((app, entry, _)) = session(&device)? else {
        return Ok(true);
    };
    check(deadline)?;
    let to = app.transport_id.as_str();
    match (action, entry) {
        (Action::Stop, _) => device.receiver.stop_app(app.session_id.as_str()),
        (Action::Volume(level), _) => device.receiver.set_volume(level.clamp(0.0, 1.0)).map(drop),
        (Action::Mute(muted), _) => device.receiver.set_volume(muted).map(drop),
        (Action::Play, Some(e)) => device.media.play(to, e.media_session_id).map(drop),
        (Action::Pause, Some(e)) => device.media.pause(to, e.media_session_id).map(drop),
        (Action::Seek(time), Some(e)) => device
            .media
            .seek(to, e.media_session_id, Some(time), None)
            .map(drop),
        (Action::Speed(rate), Some(e)) => {
            let set = |rate: f32| {
                request(
                    &device,
                    json!({ "type": "SET_PLAYBACK_RATE", "mediaSessionId": e.media_session_id, "playbackRate": rate }),
                )
            };
            set(rate)?;
            // A paused media has no speed to measure.
            if rate == 1.0 || !matches!(e.player_state, PlayerState::Playing) {
                return Ok(true);
            }
            if is_applied(rate, measure_speed(&device, to)?) {
                return Ok(true);
            }
            set(1.0)?;
            return Ok(false);
        }
        (Action::Subtitle(subtitle), Some(e)) => {
            let message = json!({ "type": "EDIT_TRACKS_INFO", "mediaSessionId": e.media_session_id, "activeTrackIds": active_tracks(subtitle) });
            return request(&device, message).map(|_| true);
        }
        (_, None) => Ok(()),
    }
    .map(|()| true)
    .map_err(text)
}

#[cfg(test)]
mod tests;
