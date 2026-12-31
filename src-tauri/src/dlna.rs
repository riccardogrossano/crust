use std::{
    collections::HashMap,
    net::{IpAddr, UdpSocket},
    time::{Duration, Instant},
};

use crate::{
    device::{Action, Device, Devices, NO_ANSWER, Playback, Protocol, check},
    media::{DLNA_FEATURES, SharedFile},
};

const RENDERER: &str = "urn:schemas-upnp-org:device:MediaRenderer:1";
const AV_TRANSPORT: &str = "urn:schemas-upnp-org:service:AVTransport:1";
const RENDERING_CONTROL: &str = "urn:schemas-upnp-org:service:RenderingControl:1";

/// Keeps `devices` up to date for as long as the app runs.
pub fn discover(devices: Devices) {
    std::thread::spawn(move || {
        let mut seen: HashMap<String, (String, Instant)> = HashMap::new();
        loop {
            let round = Instant::now();
            // A new socket each time follows network changes and late permissions.
            if let Err(error) = search(&devices, &mut seen, round + Duration::from_secs(5)) {
                eprintln!("DLNA search failed: {error}");
            }
            // Three missed answers, since UDP loses some.
            expire(&devices, &mut seen, Duration::from_secs(35));
            std::thread::sleep(Duration::from_secs(10).saturating_sub(round.elapsed()));
        }
    });
}

fn expire(devices: &Devices, seen: &mut HashMap<String, (String, Instant)>, max_age: Duration) {
    seen.retain(|_, (_, last)| last.elapsed() < max_age);
    // By id: a TV that moved to another address is still there under the new one.
    devices.lock().unwrap().retain(|id, device| {
        !matches!(device.protocol, Protocol::Dlna { .. })
            || seen.values().any(|(seen_id, _)| seen_id == id)
    });
}

fn search(
    devices: &Devices,
    seen: &mut HashMap<String, (String, Instant)>,
    until: Instant,
) -> std::io::Result<()> {
    let socket = UdpSocket::bind("0.0.0.0:0")?;
    let request = format!(
        "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: {RENDERER}\r\n\r\n"
    );
    socket.send_to(request.as_bytes(), "239.255.255.250:1900")?;
    let mut buffer = [0; 2048];
    loop {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Ok(());
        }
        socket.set_read_timeout(Some(left))?;
        let Ok((length, sender)) = socket.recv_from(&mut buffer) else {
            return Ok(());
        };
        let answer = String::from_utf8_lossy(&buffer[..length]);
        let Some(location) = header(&answer, "location") else {
            continue;
        };
        if let Some((_, last)) = seen.get_mut(location) {
            *last = Instant::now();
        } else if let Some(device) = describe(location, sender.ip()) {
            seen.insert(location.into(), (device.id.clone(), Instant::now()));
            devices.lock().unwrap().insert(device.id.clone(), device);
        }
    }
}

fn header<'a>(answer: &'a str, name: &str) -> Option<&'a str> {
    answer
        .lines()
        .filter_map(|line| line.split_once(':'))
        .find(|(key, _)| key.trim().eq_ignore_ascii_case(name))
        .map(|(_, value)| value.trim())
}

/// Reads the description of the device at `location`, which must be the one that answered:
/// otherwise anyone on the network could make us call other hosts.
fn describe(location: &str, sender: IpAddr) -> Option<Device> {
    let (authority, _) = location.strip_prefix("http://")?.split_once('/')?;
    let host = authority
        .split_once(':')
        .map_or(authority, |(host, _)| host);
    if host.parse() != Ok(sender) {
        return None;
    }
    let xml = agent()
        .get(location)
        .call()
        .ok()?
        .body_mut()
        .read_to_string()
        .ok()?;
    let control_url = |service: &str| {
        let block = xml
            .split("<service>")
            .skip(1)
            .find(|block| tag(block, "serviceType").as_deref() == Some(service))?;
        let url = tag(block, "controlURL")?;
        let path = url.strip_prefix("http://").map_or(url.as_str(), |rest| {
            rest.split_once('/').map_or("", |r| r.1)
        });
        Some(format!(
            "http://{authority}/{}",
            path.trim_start_matches('/')
        ))
    };
    Some(Device {
        id: tag(&xml, "UDN")?,
        name: tag(&xml, "friendlyName")?,
        protocol: Protocol::Dlna {
            ip: sender,
            av_transport: control_url(AV_TRANSPORT)?,
            rendering_control: control_url(RENDERING_CONTROL)?,
        },
    })
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(8)))
        // UPnP errors come with status 500 and an explanation.
        .http_status_as_error(false)
        // A redirect could lead to another host.
        .max_redirects(0)
        .build()
        .into()
}

// shortcut: finds plain, unprefixed tags, as UPnP devices send them; use an XML parser if one does not
fn tag(xml: &str, name: &str) -> Option<String> {
    let (_, rest) = xml.split_once(&format!("<{name}>"))?;
    let (value, _) = rest.split_once(&format!("</{name}>"))?;
    let value = value
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&");
    Some(value)
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn call(url: &str, service: &str, action: &str, arguments: &str) -> Result<String, String> {
    let failed = |e: ureq::Error| match e {
        ureq::Error::Timeout(_) => NO_ANSWER.to_string(),
        e => format!("Errore DLNA: {e}"),
    };
    let body = format!(
        r#"<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:{action} xmlns:u="{service}"><InstanceID>0</InstanceID>{arguments}</u:{action}></s:Body></s:Envelope>"#
    );
    let mut response = agent()
        .post(url)
        .header("Content-Type", "text/xml; charset=\"utf-8\"")
        .header("SOAPACTION", format!("\"{service}#{action}\""))
        .send(body)
        .map_err(failed)?;
    let xml = response.body_mut().read_to_string().map_err(failed)?;
    if response.status().is_success() {
        return Ok(xml);
    }
    let code = tag(&xml, "errorCode").unwrap_or_else(|| response.status().to_string());
    Err(format!("La TV ha rifiutato il comando {action} ({code})"))
}

fn transport_state(url: &str) -> Result<String, String> {
    let info = call(url, AV_TRANSPORT, "GetTransportInfo", "")?;
    if tag(&info, "CurrentTransportStatus").as_deref() == Some("ERROR_OCCURRED") {
        return Err("La TV non riesce a riprodurre questo file".into());
    }
    Ok(tag(&info, "CurrentTransportState").unwrap_or_default())
}

fn is_stopped(state: &str) -> bool {
    matches!(state, "STOPPED" | "NO_MEDIA_PRESENT")
}

pub fn load(
    url: &str,
    file: &SharedFile,
    media: &str,
    start: f32,
    deadline: Instant,
) -> Result<(), String> {
    let class = match file.mime.split('/').next() {
        Some("image") => "object.item.imageItem.photo",
        Some("audio") => "object.item.audioItem.musicTrack",
        _ => "object.item.videoItem",
    };
    let metadata = format!(
        r#"<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="1" parentID="0" restricted="1"><dc:title>{}</dc:title><upnp:class>{class}</upnp:class><res protocolInfo="http-get:*:{}:{DLNA_FEATURES}">{media}</res></item></DIDL-Lite>"#,
        escape(&file.name()),
        file.mime,
    );
    // Some TVs refuse a new media while another one plays. An old error must not block this one.
    if !transport_state(url).is_ok_and(|state| is_stopped(&state)) {
        let _ = call(url, AV_TRANSPORT, "Stop", "");
    }
    check(deadline)?;
    let arguments = format!(
        "<CurrentURI>{media}</CurrentURI><CurrentURIMetaData>{}</CurrentURIMetaData>",
        escape(&metadata)
    );
    call(url, AV_TRANSPORT, "SetAVTransportURI", &arguments)?;
    check(deadline)?;
    call(url, AV_TRANSPORT, "Play", "<Speed>1</Speed>")?;

    // The TV accepts any file at first: only its state tells whether it can play it.
    let mut opening = false;
    loop {
        let state = transport_state(url)?;
        if state == "PLAYING" {
            return if start > 0.0 {
                seek(url, start)
            } else {
                Ok(())
            };
        }
        if opening && is_stopped(&state) {
            return Err(
                "La TV non riesce a riprodurre il file: formato non supportato o computer non raggiungibile"
                    .into(),
            );
        }
        opening |= state == "TRANSITIONING";
        std::thread::sleep(Duration::from_millis(300));
        // The user is told it failed, so it must not start later.
        check(deadline).inspect_err(|_| {
            let _ = call(url, AV_TRANSPORT, "Stop", "");
        })?;
    }
}

/// `token` identifies our media: None means the TV stopped or moved on to something else.
pub fn status(
    av_transport: &str,
    rendering_control: &str,
    token: &str,
) -> Result<Option<Playback>, String> {
    let state = transport_state(av_transport)?;
    let position = call(av_transport, AV_TRANSPORT, "GetPositionInfo", "")?;
    let foreign = tag(&position, "TrackURI").is_some_and(|u| !u.is_empty() && !u.contains(token));
    if is_stopped(&state) || foreign {
        return Ok(None);
    }
    let master = "<Channel>Master</Channel>";
    // Not every TV lets others control the volume.
    let volume = call(rendering_control, RENDERING_CONTROL, "GetVolume", master).ok();
    let mute = call(rendering_control, RENDERING_CONTROL, "GetMute", master).ok();

    let read = |name| tag(&position, name).and_then(|text| seconds(&text));
    let time = read("RelTime").unwrap_or(0.0);
    let duration = read("TrackDuration").filter(|duration| *duration > 0.0);
    Ok(Some(Playback {
        // Usually the TV just stops, but a Sony BRAVIA was once seen "playing" past the end.
        finished: duration.is_some_and(|duration| time >= duration),
        paused: state == "PAUSED_PLAYBACK",
        time,
        duration,
        volume: volume
            .and_then(|xml| tag(&xml, "CurrentVolume")?.parse::<f32>().ok())
            .map(|volume| volume / 100.0),
        muted: mute
            .and_then(|xml| tag(&xml, "CurrentMute"))
            .is_some_and(|mute| mute == "1" || mute.eq_ignore_ascii_case("true")),
        speed: None,
    }))
}

/// Parses `H:MM:SS` with optional decimals. Devices send `NOT_IMPLEMENTED` for unknown values.
fn seconds(text: &str) -> Option<f32> {
    text.split(':').try_fold(0.0, |total, part| {
        Some(total * 60.0 + part.parse::<f32>().ok()?)
    })
}

fn seek(url: &str, time: f32) -> Result<(), String> {
    let time = time.max(0.0) as u32;
    let target = format!("{}:{:02}:{:02}", time / 3600, time / 60 % 60, time % 60);
    let arguments = format!("<Unit>REL_TIME</Unit><Target>{target}</Target>");
    call(url, AV_TRANSPORT, "Seek", &arguments).map(drop)
}

/// Stops the TV, unless it is playing something else than our media.
pub fn stop_ours(url: &str, token: &str) -> Result<(), String> {
    let position = call(url, AV_TRANSPORT, "GetPositionInfo", "")?;
    if tag(&position, "TrackURI").is_some_and(|uri| uri.contains(token)) {
        call(url, AV_TRANSPORT, "Stop", "")?;
    }
    Ok(())
}

pub fn control(
    av_transport: &str,
    rendering_control: &str,
    action: Action,
    deadline: Instant,
) -> Result<bool, String> {
    check(deadline)?;
    let transport = |name, arguments: &str| call(av_transport, AV_TRANSPORT, name, arguments);
    let rendering = |name, arguments: String| {
        let arguments = format!("<Channel>Master</Channel>{arguments}");
        call(rendering_control, RENDERING_CONTROL, name, &arguments)
    };
    match action {
        Action::Play => transport("Play", "<Speed>1</Speed>"),
        Action::Pause => transport("Pause", ""),
        Action::Stop => transport("Stop", ""),
        Action::Seek(time) => return seek(av_transport, time).map(|()| true),
        // shortcut: assumes the usual 0-100 range; read it from the device if a TV uses another
        Action::Volume(level) => rendering(
            "SetVolume",
            format!(
                "<DesiredVolume>{}</DesiredVolume>",
                (level.clamp(0.0, 1.0) * 100.0).round()
            ),
        ),
        Action::Mute(muted) => rendering(
            "SetMute",
            format!("<DesiredMute>{}</DesiredMute>", u8::from(muted)),
        ),
        Action::Speed(_) | Action::Subtitle(_) => {
            return Err("Non disponibile con DLNA".into());
        }
    }
    .map(|_| true)
}

#[cfg(test)]
mod tests;
