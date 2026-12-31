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
    let output = Command::new(tool("ffprobe").unwrap())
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
    let image = thumbnail(&video, 1.0).unwrap();
    assert!(image.starts_with(&[0xff, 0xd8]), "not a JPEG");
    assert!(thumbnail(&dir.0.join("missing.mkv"), 1.0).is_none());
}

/// Two AC3 5.1 tracks and two subtitles. None without FFmpeg.
pub fn make_test_video(dir: &Path) -> Option<PathBuf> {
    let srt = dir.join("source.txt");
    std::fs::write(&srt, "1\n00:00:00,500 --> 00:00:01,000\nPerché sì\n").unwrap();
    let video = dir.join("embedded.mkv");
    let status = Command::new(tool("ffmpeg")?)
        .args(["-v", "error", "-y", "-f", "lavfi", "-i"])
        .args(["color=s=64x64:d=2", "-f", "lavfi", "-i"])
        .args(["anullsrc=cl=5.1:d=2", "-f", "srt", "-i"])
        .arg(&srt)
        .args([
            "-map", "0", "-map", "1", "-map", "1", "-map", "2", "-map", "2",
        ])
        .args(["-c:s", "srt", "-c:a", "ac3", "-t", "2"])
        .args([
            "-metadata:s:a:0",
            "language=ita",
            "-metadata:s:a:1",
            "language=eng",
        ])
        .args(["-metadata:s:s:0", "language=ita", "-metadata:s:s:0"])
        .args(["title=Completi", "-metadata:s:s:1", "language=eng"])
        .arg(&video)
        .status();
    assert!(status.unwrap().success());
    Some(video)
}
