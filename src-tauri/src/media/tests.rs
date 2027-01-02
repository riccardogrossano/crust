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
    let Some(video) = ffmpeg::tests::make_test_video(&dir) else {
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

#[test]
fn understands_the_ranges_tvs_ask_for() {
    assert_eq!(parse_range("bytes=2-4", 10), Some((2, 5)));
    assert_eq!(parse_range("bytes=2-", 10), Some((2, 10)));
    assert_eq!(parse_range("bytes=2-99", 10), Some((2, 10)));
    assert_eq!(parse_range("bytes=-3", 10), Some((7, 10)));
    assert_eq!(parse_range("bytes=-30", 10), Some((0, 10)));
    // Past the end: answered with 416.
    assert_eq!(parse_range("bytes=10-", 10), Some((10, 10)));
    for invalid in ["bytes=4-2", "bytes=a-b", "bytes=1-2,4-5", "bytes=-", "2-4"] {
        assert_eq!(parse_range(invalid, 10), None, "{invalid}");
    }
}
