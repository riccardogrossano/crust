//! Optional: without FFmpeg installed, only separate subtitle files are offered.

use std::{
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
};

use serde_json::Value;

/// Subtitles made of text. The others are pictures, which cannot become WebVTT.
const TEXT_CODECS: [&str; 6] = ["subrip", "ass", "ssa", "mov_text", "webvtt", "text"];

#[derive(Clone)]
pub struct Track {
    stream: u64,
    /// ISO 639-2 code, or `und`.
    pub language: String,
    title: Option<String>,
}

impl Track {
    /// The language, with the title if there is one: `ita · Forced`.
    pub fn label(&self) -> String {
        match &self.title {
            Some(title) => format!("{} · {title}", self.language),
            None => self.language.clone(),
        }
    }
}

#[derive(Default)]
pub struct Probe {
    pub audio: Vec<Track>,
    pub subtitles: Vec<Track>,
    /// In seconds.
    pub duration: f32,
}

// shortcut: a second Crust running at once would lose its files here; add the process id if it matters
pub fn base_dir() -> PathBuf {
    // Not the app identifier: macOS keeps the data of the web view in a folder with that name.
    std::env::temp_dir().join("crust-media")
}

/// Deletes every temporary file, also those left by a crash.
pub fn clean() {
    let _ = std::fs::remove_dir_all(base_dir());
}

/// A private folder, deleted with this value.
struct TempDir(PathBuf);

impl TempDir {
    fn new(name: &str) -> std::io::Result<Self> {
        let dir = base_dir().join(name);
        std::fs::create_dir_all(&dir)?;
        Ok(Self(dir))
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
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

/// What is inside `video`; nothing without FFmpeg.
pub fn probe(video: &Path) -> Probe {
    let Some(ffprobe) = tool("ffprobe") else {
        return Probe::default();
    };
    let entries = "format=duration:stream=index,codec_type,codec_name:stream_tags=language,title";
    let output = Command::new(ffprobe)
        .args(["-v", "error", "-of", "json", "-show_entries", entries, "-i"])
        .arg(video)
        .stdin(Stdio::null())
        .output();
    let json: Value = output
        .ok()
        .and_then(|output| serde_json::from_slice(&output.stdout).ok())
        .unwrap_or_default();
    let text = |value: &Value| value.as_str().map(String::from);
    let tracks = |kind: &str, codecs: Option<&[&str]>| {
        json["streams"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|s| s["codec_type"] == kind)
            .filter(|s| {
                codecs.is_none_or(|c| c.contains(&s["codec_name"].as_str().unwrap_or_default()))
            })
            .filter_map(|s| {
                Some(Track {
                    stream: s["index"].as_u64()?,
                    language: text(&s["tags"]["language"]).unwrap_or_else(|| "und".into()),
                    title: text(&s["tags"]["title"]),
                })
            })
            .collect()
    };
    Probe {
        audio: tracks("audio", None),
        subtitles: tracks("subtitle", Some(&TEXT_CODECS)),
        duration: text(&json["format"]["duration"])
            .and_then(|duration| duration.parse().ok())
            .unwrap_or(0.0),
    }
}

/// A copy of a video with one audio track, in stereo AAC: TVs can change its speed.
pub struct Prepared {
    pub path: PathBuf,
    _dir: TempDir,
}

/// The FFmpeg run that is preparing a copy, if any.
#[derive(Default)]
pub struct Preparing(Mutex<Option<Child>>);

impl Preparing {
    pub fn cancel(&self) {
        if let Some(mut ffmpeg) = self.0.lock().unwrap().take() {
            let _ = ffmpeg.kill();
            let _ = ffmpeg.wait();
        }
    }

    /// Returns None when cancelled.
    pub fn run(
        &self,
        video: &Path,
        track: &Track,
        duration: f32,
        name: &str,
        on_progress: impl Fn(f32),
    ) -> Result<Option<Prepared>, String> {
        const FAILED: &str = "La preparazione del file non è riuscita";
        let failed = |e: std::io::Error| format!("{FAILED}: {e}");
        let ffmpeg = tool("ffmpeg").ok_or("Per preparare il file serve FFmpeg")?;
        let dir = TempDir::new(name).map_err(failed)?;
        let size = video.metadata().map_err(failed)?.len();
        // The copy is about as big as the original. Leave some room for the system.
        if fs4::available_space(&dir.0).map_err(failed)? < size + 2_000_000_000 {
            return Err("Non c'è abbastanza spazio su disco per preparare il file".into());
        }
        let path = dir.0.join("video.mkv");
        let mut child = Command::new(ffmpeg)
            .args(["-nostdin", "-v", "error", "-progress", "pipe:1", "-y", "-i"])
            .arg(video)
            // The capital V leaves out cover pictures.
            .args(["-map", "0:V:0", "-map", &format!("0:{}", track.stream)])
            .args(["-c:v", "copy", "-c:a", "aac", "-ac", "2", "-b:a", "192k"])
            .arg(&path)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(failed)?;
        let id = child.id();
        let progress = child.stdout.take();
        {
            let mut running = self.0.lock().unwrap();
            if running.is_some() {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Un altro file è già in preparazione".into());
            }
            *running = Some(child);
        }
        // Ends when FFmpeg does, also if it is cancelled.
        for line in BufReader::new(progress.ok_or(FAILED)?)
            .lines()
            .map_while(Result::ok)
        {
            if let Some(time) = line.strip_prefix("out_time_us=")
                && let Ok(time) = time.parse::<f32>()
                && duration > 0.0
            {
                on_progress((time / 1_000_000.0 / duration).clamp(0.0, 1.0));
            }
        }
        let finished = self.0.lock().unwrap().take_if(|child| child.id() == id);
        let Some(mut child) = finished else {
            return Ok(None);
        };
        if !child.wait().map_err(failed)?.success() {
            return Err(FAILED.into());
        }
        Ok(Some(Prepared { path, _dir: dir }))
    }
}

/// Subtitles being written to a temporary folder.
pub struct Extraction {
    ffmpeg: Mutex<Child>,
    dir: TempDir,
}

impl Extraction {
    /// One run for all the tracks, since each run reads the whole video.
    pub fn start(video: &Path, tracks: &[Track], name: &str) -> Option<Self> {
        let dir = TempDir::new(name).ok()?;
        let mut command = Command::new(tool("ffmpeg")?);
        command
            .args(["-nostdin", "-v", "error", "-y", "-i"])
            .arg(video);
        for (index, track) in tracks.iter().enumerate() {
            command
                .args(["-map", &format!("0:{}", track.stream)])
                .arg(dir.0.join(format!("{index}.vtt")));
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
        std::fs::read(self.dir.0.join(format!("{index}.vtt")))
    }
}

impl Drop for Extraction {
    fn drop(&mut self) {
        if let Ok(ffmpeg) = self.ffmpeg.get_mut() {
            let _ = ffmpeg.kill();
            let _ = ffmpeg.wait();
        }
    }
}

#[cfg(test)]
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn prepares_the_chosen_audio_in_stereo() {
        let dir = TempDir::new(&format!("test-prepare-{}", std::process::id())).unwrap();
        let Some(video) = make_test_video(&dir.0) else {
            eprintln!("skipped: FFmpeg is not installed");
            return;
        };
        let probed = probe(&video);
        assert_eq!(probed.audio.len(), 2);
        assert!((probed.duration - 2.0).abs() < 0.2);

        let last = Cell::new(0.0);
        let name = format!("test-prepared-{}", std::process::id());
        let preparing = Preparing::default();
        let prepared = preparing
            .run(&video, &probed.audio[1], probed.duration, &name, |p| {
                last.set(p)
            })
            .unwrap()
            .unwrap();
        assert!(last.get() > 0.9, "{}", last.get());
        let output = Command::new(tool("ffprobe").unwrap())
            .args(["-v", "error", "-of", "csv=p=0", "-show_entries"])
            .arg("stream=codec_name,channels:stream_tags=language")
            .arg(&prepared.path)
            .output()
            .unwrap();
        let streams = String::from_utf8(output.stdout).unwrap();
        assert!(streams.contains("aac,2,eng"), "{streams}");
        assert!(!streams.contains("ita"), "{streams}");

        let path = prepared.path.clone();
        drop(prepared);
        assert!(!path.exists());
    }
}
