//! Optional: without FFmpeg installed, only separate subtitle files are offered.

use std::{
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
};

use serde_json::Value;

/// Subtitles made of text. The others are pictures, which cannot become WebVTT.
const TEXT_CODECS: [&str; 6] = ["subrip", "ass", "ssa", "mov_text", "webvtt", "text"];

pub struct Track {
    stream: u64,
    /// ISO 639-2 code, or `und`.
    pub language: String,
    pub title: Option<String>,
}

/// Apps opened from the Finder do not get the PATH of the terminal, hence the usual folders.
fn tool(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .chain(["/opt/homebrew/bin".into(), "/usr/local/bin".into()])
        .map(|dir| {
            dir.join(name)
                .with_extension(std::env::consts::EXE_EXTENSION)
        })
        .find(|path| path.is_file())
}

/// The text subtitles inside `video`.
pub fn tracks(video: &Path) -> Vec<Track> {
    let Some(ffprobe) = tool("ffprobe") else {
        return Vec::new();
    };
    let entries = "stream=index,codec_name:stream_tags=language,title";
    let output = Command::new(ffprobe)
        .args(["-v", "error", "-select_streams", "s", "-of", "json"])
        .args(["-show_entries", entries, "-i"])
        .arg(video)
        .stdin(Stdio::null())
        .output();
    let json: Value = output
        .ok()
        .and_then(|output| serde_json::from_slice(&output.stdout).ok())
        .unwrap_or_default();
    let text = |value: &Value| value.as_str().map(String::from);
    json["streams"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|s| TEXT_CODECS.contains(&s["codec_name"].as_str().unwrap_or_default()))
        .filter_map(|s| {
            Some(Track {
                stream: s["index"].as_u64()?,
                language: text(&s["tags"]["language"]).unwrap_or_else(|| "und".into()),
                title: text(&s["tags"]["title"]),
            })
        })
        .collect()
}

/// Subtitles being written to a private folder, which is deleted with this value.
pub struct Extraction {
    ffmpeg: Mutex<Child>,
    dir: PathBuf,
}

impl Extraction {
    /// One run for all the tracks, since each run reads the whole video.
    pub fn start(video: &Path, tracks: &[Track], name: &str) -> Option<Self> {
        let dir = std::env::temp_dir().join(format!("crust-{name}"));
        std::fs::create_dir_all(&dir).ok()?;
        let mut command = Command::new(tool("ffmpeg")?);
        command
            .args(["-nostdin", "-v", "error", "-y", "-i"])
            .arg(video);
        for (index, track) in tracks.iter().enumerate() {
            command
                .args(["-map", &format!("0:{}", track.stream)])
                .arg(dir.join(format!("{index}.vtt")));
        }
        let ffmpeg = command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        Some(Self {
            ffmpeg: Mutex::new(ffmpeg),
            dir,
        })
    }

    /// Reads a track, waiting for FFmpeg to finish.
    pub fn read(&self, index: usize) -> std::io::Result<Vec<u8>> {
        self.ffmpeg.lock().unwrap().wait()?;
        std::fs::read(self.dir.join(format!("{index}.vtt")))
    }
}

impl Drop for Extraction {
    fn drop(&mut self) {
        if let Ok(ffmpeg) = self.ffmpeg.get_mut() {
            let _ = ffmpeg.kill();
            let _ = ffmpeg.wait();
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

#[cfg(test)]
pub fn make_test_video(dir: &Path) -> Option<PathBuf> {
    let srt = dir.join("source.txt");
    std::fs::write(&srt, "1\n00:00:00,500 --> 00:00:01,000\nPerché sì\n").unwrap();
    let video = dir.join("embedded.mkv");
    let status = Command::new(tool("ffmpeg")?)
        .args(["-v", "error", "-y", "-f", "lavfi", "-i"])
        .args(["color=s=64x64:d=2", "-f", "srt", "-i"])
        .arg(&srt)
        .args(["-map", "0", "-map", "1", "-map", "1", "-c:s", "srt"])
        .args(["-metadata:s:s:0", "language=ita", "-metadata:s:s:0"])
        .args(["title=Completi", "-metadata:s:s:1", "language=eng"])
        .arg(&video)
        .status();
    assert!(status.unwrap().success());
    Some(video)
}
