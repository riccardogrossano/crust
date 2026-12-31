use super::*;
use axum::{Router, extract::State, http::HeaderMap, routing::any};
use std::sync::{Arc, Mutex};

/// What the fake TV answers, and the requests it received.
#[derive(Default)]
struct Tv {
    states: Vec<&'static str>,
    position: &'static str,
    requests: Vec<String>,
}

async fn answer(State(tv): State<Arc<Mutex<Tv>>>, headers: HeaderMap, body: String) -> String {
    let mut tv = tv.lock().unwrap();
    let Some(action) = headers.get("soapaction") else {
        return format!(
            "<friendlyName>TV &amp; co</friendlyName><UDN>uuid:1</UDN><service><serviceType>{RENDERING_CONTROL}</serviceType><controlURL>/rc</controlURL></service><service><serviceType>{AV_TRANSPORT}</serviceType><controlURL>http://evil.example/av</controlURL></service>"
        );
    };
    let action = action.to_str().unwrap().to_string();
    tv.requests.push(body);
    if action.contains("GetTransportInfo") {
        let state = if tv.states.len() > 1 {
            tv.states.remove(0)
        } else {
            tv.states[0]
        };
        format!("<CurrentTransportState>{state}</CurrentTransportState>")
    } else if action.contains("GetPositionInfo") {
        tv.position.into()
    } else {
        "<CurrentVolume>9</CurrentVolume><CurrentMute>1</CurrentMute>".into()
    }
}

fn fake(states: &[&'static str], position: &'static str) -> (String, Arc<Mutex<Tv>>) {
    let tv = Arc::new(Mutex::new(Tv {
        states: states.to_vec(),
        position,
        ..Default::default()
    }));
    let app = Router::new().fallback(any(answer)).with_state(tv.clone());
    let (send, receive) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            send.send(listener.local_addr().unwrap()).unwrap();
            axum::serve(listener, app).await.unwrap();
        });
    });
    (format!("http://{}/", receive.recv().unwrap()), tv)
}

#[test]
fn describes_only_the_device_that_answered() {
    let (url, _) = fake(&["STOPPED"], "");
    assert!(describe(&url, "192.0.2.1".parse().unwrap()).is_none());
    let device = describe(&url, "127.0.0.1".parse().unwrap()).unwrap();
    assert_eq!(device.name, "TV & co");
    let Protocol::Dlna { av_transport, .. } = device.protocol else {
        panic!("not DLNA");
    };
    assert_eq!(av_transport, format!("{url}av"));
}

#[test]
fn a_tv_that_changes_address_stays_in_the_list() {
    let (url, _) = fake(&["STOPPED"], "");
    let tv = describe(&url, "127.0.0.1".parse().unwrap()).unwrap();
    let id = tv.id.clone();
    let devices = Devices::default();
    devices.lock().unwrap().insert(id.clone(), tv);
    let old = Instant::now() - Duration::from_secs(60);
    let mut seen = HashMap::from([
        ("old address".to_string(), (id.clone(), old)),
        ("new address".to_string(), (id.clone(), Instant::now())),
    ]);
    expire(&devices, &mut seen, Duration::from_secs(35));
    assert!(devices.lock().unwrap().contains_key(&id));
    seen.get_mut("new address").unwrap().1 = old;
    expire(&devices, &mut seen, Duration::from_secs(35));
    assert!(devices.lock().unwrap().is_empty());
}

#[test]
fn escapes_text_for_xml() {
    assert_eq!(escape("<a & \"b\">"), "&lt;a &amp; &quot;b&quot;&gt;");
}

#[test]
fn load_waits_for_the_tv_to_play() {
    let path = std::env::temp_dir().join(format!("crust & {}.mkv", std::process::id()));
    std::fs::write(&path, "").unwrap();
    let file = SharedFile::new(path.clone()).unwrap();
    std::fs::remove_file(path).unwrap();
    let deadline = || Instant::now() + Duration::from_secs(5);

    let (url, tv) = fake(&["STOPPED", "STOPPED", "TRANSITIONING", "PLAYING"], "");
    load(&url, &file, "http://mac/token.mkv", 0.0, deadline()).unwrap();
    let sent = tv.lock().unwrap().requests.join("\n");
    assert!(sent.contains("<CurrentURI>http://mac/token.mkv</CurrentURI>"));
    // Escaped once for the metadata and once for the message around it.
    assert!(sent.contains("crust &amp;amp; "), "{sent}");
    assert!(sent.contains("http-get:*:video/x-matroska:DLNA.ORG_OP=01"));

    let (url, _) = fake(&["STOPPED", "TRANSITIONING", "STOPPED"], "");
    assert!(load(&url, &file, "http://mac/token.mkv", 0.0, deadline()).is_err());
}

#[test]
fn closing_stops_only_our_media() {
    let stopped = |position| {
        let (url, tv) = fake(&["PLAYING"], position);
        stop_ours(&url, "token").unwrap();
        let requests = tv.lock().unwrap().requests.join("");
        requests.contains("u:Stop")
    };
    assert!(stopped("<TrackURI>http://mac/token.mkv</TrackURI>"));
    assert!(!stopped("<TrackURI>http://other/film.mkv</TrackURI>"));
}

#[test]
fn status_recognizes_the_end_and_other_media() {
    let status = |state, position| {
        let (url, _) = fake(&[state], position);
        status(&url, &url, "token").unwrap()
    };
    let ours = "<TrackURI>http://mac/token.mkv</TrackURI><TrackDuration>1:00:40.000</TrackDuration><RelTime>0:01:05.500</RelTime>";
    let playing = status("PLAYING", ours).unwrap();
    assert_eq!((playing.time, playing.duration), (65.5, Some(3640.0)));
    assert_eq!((playing.volume, playing.muted), (Some(0.09), true));
    assert!(!playing.finished && !playing.paused);

    let past_the_end = "<TrackURI>http://mac/token.mkv</TrackURI><TrackDuration>0:00:40</TrackDuration><RelTime>0:00:41</RelTime>";
    assert!(status("PLAYING", past_the_end).unwrap().finished);
    assert!(status("STOPPED", ours).is_none());
    assert!(status("PLAYING", "<TrackURI>http://other/film.mp4</TrackURI>").is_none());
    let unknown = status("PLAYING", "<TrackDuration>NOT_IMPLEMENTED</TrackDuration>").unwrap();
    assert!(!unknown.finished && unknown.duration.is_none());
}
