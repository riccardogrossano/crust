use super::*;
use std::cell::Cell;

/// The streams of the copy with the second audio track.
fn prepare(stereo: bool) -> Option<String> {
    let id = format!("{}-{stereo}", std::process::id());
    let dir = TempDir::new(&format!("test-prepare-{id}")).unwrap();
    let video = make_test_video(&dir.0)?;
    let probed = probe(&video);
    assert_eq!(probed.audio.len(), 2);
    assert!((probed.duration - 2.0).abs() < 0.2);

    let last = Cell::new(0.0);
    let track = &probed.audio[1];
    let name = format!("test-prepared-{id}");
    let prepared = Preparing::default()
        .run(&video, track, stereo, probed.duration, &name, |p| {
            last.set(p)
        })
        .unwrap()
        .unwrap();
    assert_eq!(prepared.stereo, stereo);
    assert!(last.get() > 0.9, "{}", last.get());
    let output = tool("ffprobe")
        .unwrap()
        .args(["-v", "error", "-of", "csv=p=0", "-show_entries"])
        .arg("stream=codec_name,channels:stream_tags=language")
        .arg(&prepared.path)
        .output()
        .unwrap();
    let path = prepared.path.clone();
    drop(prepared);
    assert!(!path.exists());
    Some(String::from_utf8(output.stdout).unwrap())
}

#[test]
fn copies_only_the_chosen_audio() {
    let Some(streams) = prepare(false) else {
        eprintln!("skipped: FFmpeg is not installed");
        return;
    };
    assert!(streams.contains("ac3,6,eng"), "{streams}");
    assert!(!streams.contains("ita"), "{streams}");
}

#[test]
fn converts_the_chosen_audio_to_stereo() {
    let Some(streams) = prepare(true) else {
        eprintln!("skipped: FFmpeg is not installed");
        return;
    };
    assert!(streams.contains("aac,2,eng"), "{streams}");
}

#[test]
fn never_copies_audio_the_tv_drops() {
    let track = |codec: &str, channels| Track {
        stream: 1,
        language: "ita".into(),
        title: None,
        codec: codec.into(),
        channels,
    };
    assert!(track("ac3", 6).is_playable() && track("aac", 2).is_playable());
    assert!(!track("aac", 6).is_playable() && !track("dts", 6).is_playable());
}

#[test]
fn takes_a_small_frame() {
    let dir = TempDir::new(&format!("test-thumbnail-{}", std::process::id())).unwrap();
    let Some(video) = make_test_video(&dir.0) else {
        eprintln!("skipped: FFmpeg is not installed");
        return;
    };
    let image = thumbnail(&video, 0.0, 320, true).unwrap();
    assert!(image.starts_with(&[0xff, 0xd8]), "not a JPEG");
    assert!(thumbnail(&dir.0.join("missing.mkv"), 1.0, 320, false).is_none());

    // With a gap where the frame is, as in a download.
    let mut bytes = std::fs::read(&video).unwrap();
    let middle = bytes.len() / 2;
    bytes[700..middle].fill(0);
    std::fs::write(&video, bytes).unwrap();
    assert!(thumbnail(&video, 0.0, 320, true).is_none());
}

#[test]
fn takes_a_frame_of_av1() {
    // FFmpeg needs another library for it.
    let Some(ours) = bundled("ffmpeg") else {
        eprintln!("skipped: run scripts/ffmpeg.sh first");
        return;
    };
    assert!(ours.is_file());
    let image = thumbnail(&media("av1.mkv"), 1.0, 320, false).unwrap();
    assert!(image.starts_with(&[0xff, 0xd8]), "not a JPEG");
}

fn media(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tests/media")
        .join(name)
}

/// Two AC3 5.1 tracks and two subtitles. None without FFmpeg.
pub fn make_test_video(dir: &Path) -> Option<PathBuf> {
    tool("ffmpeg")?;
    let video = dir.join("embedded.mkv");
    std::fs::copy(media("tracks.mkv"), &video).unwrap();
    Some(video)
}
