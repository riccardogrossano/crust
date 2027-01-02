//! Everything that uses FFmpeg. Without it, only separate subtitle files are offered.

use std::{
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
};

use serde_json::Value;

use crate::language::t;

const COPY: &[&str] = &["-c:a", "copy"];
const STEREO: &[&str] = &["-c:a", "aac", "-ac", "2", "-b:a", "192k"];

/// Subtitles made of text. The others are pictures, which cannot become WebVTT.
const TEXT_CODECS: [&str; 6] = ["subrip", "ass", "ssa", "mov_text", "webvtt", "text"];

#[derive(Clone)]
pub struct Track {
    stream: u64,
    /// ISO 639-2 code, or `und`.
    pub language: String,
    title: Option<String>,
    codec: String,
    channels: u64,
}

impl Track {
    /// Whether TVs play this audio as it is. A Sony BRAVIA drops videos with AAC 5.1.
    fn is_playable(&self) -> bool {
        match self.codec.as_str() {
            "ac3" | "eac3" => true,
            "aac" | "mp3" => self.channels <= 2,
            _ => false,
        }
    }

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

/// The reduced FFmpeg inside the app, built by scripts/ffmpeg.sh.
fn bundled(name: &str) -> Option<PathBuf> {
    let suffix = std::env::consts::EXE_SUFFIX;
    let path = if cfg!(test) {
        let target = env!("TAURI_ENV_TARGET_TRIPLE");
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join(format!("binaries/crust-{name}-{target}{suffix}"))
    } else {
        let app = std::env::current_exe().ok()?;
        app.with_file_name(format!("crust-{name}{suffix}"))
    };
    path.is_file().then_some(path)
}

/// The one of the system, for apps built without ours.
/// Apps opened from the Finder do not get the PATH of the terminal, hence the usual folders.
fn installed(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .chain(["/opt/homebrew/bin".into(), "/usr/local/bin".into()])
        .map(|dir| dir.join(format!("{name}{}", std::env::consts::EXE_SUFFIX)))
        .find(|path| path.is_file())
}

fn tool(name: &str) -> Option<Command> {
    #[allow(unused_mut)]
    let mut command = Command::new(bundled(name).or_else(|| installed(name))?);
    // Otherwise a black window flashes each time.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    Some(command)
}

/// What is inside `video`; nothing without FFmpeg.
pub fn probe(video: &Path) -> Probe {
    let Some(mut ffprobe) = tool("ffprobe") else {
        return Probe::default();
    };
    let entries =
        "format=duration:stream=index,codec_type,codec_name,channels:stream_tags=language,title";
    let output = ffprobe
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
                    codec: text(&s["codec_name"]).unwrap_or_default(),
                    channels: s["channels"].as_u64().unwrap_or(0),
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

/// A small JPEG of `video` at `time`, or just before, which is faster. Where a file still
/// arriving has a gap, FFmpeg complains and gives another frame: `strict` refuses it.
pub fn thumbnail(video: &Path, time: f32, width: u32, strict: bool) -> Option<Vec<u8>> {
    let output = tool("ffmpeg")?
        .args(["-nostdin", "-v", "error"])
        .args(["-noaccurate_seek", "-ss", &time.max(0.0).to_string(), "-i"])
        .arg(video)
        .args(["-map", "0:V:0", "-frames:v", "1", "-vf"])
        .arg(format!("scale={width}:-2"))
        .args(["-pix_fmt", "yuvj420p", "-q:v", "5", "-f", "mjpeg", "pipe:1"])
        .stdin(Stdio::null())
        .output()
        .ok()?;
    let good = !output.stdout.is_empty() && (!strict || output.stderr.is_empty());
    good.then_some(output.stdout)
}

/// Leaves some room for the system.
pub fn require_space(size: u64, dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    if fs4::available_space(dir)? < size + 2_000_000_000 {
        return Err(std::io::Error::other(t("noSpace")));
    }
    Ok(())
}

/// A copy of a video with one audio track.
pub struct Prepared {
    pub path: PathBuf,
    /// In stereo AAC, the audio whose speed TVs can change.
    pub stereo: bool,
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

    /// Keeps the audio as it is, unless `stereo` is asked for or TVs could not play it.
    /// Returns None when cancelled.
    pub fn run(
        &self,
        video: &Path,
        track: &Track,
        stereo: bool,
        duration: f32,
        name: &str,
        on_progress: impl Fn(f32),
    ) -> Result<Option<Prepared>, String> {
        let message = t("prepareFailed");
        let failed = |e: std::io::Error| format!("{message}: {e}");
        let mut ffmpeg = tool("ffmpeg").ok_or(t("needsFfmpeg"))?;
        let dir = TempDir::new(name).map_err(failed)?;
        // A copy is about as big as the original.
        let size = video.metadata().map_err(failed)?.len();
        require_space(size, &dir.0).map_err(failed)?;
        let path = dir.0.join("video.mkv");
        let stereo = stereo || !track.is_playable();
        let mut child = ffmpeg
            .args(["-nostdin", "-v", "error", "-progress", "pipe:1", "-y", "-i"])
            .arg(video)
            // The capital V leaves out cover pictures.
            .args(["-map", "0:V:0", "-map", &format!("0:{}", track.stream)])
            .args(["-c:v", "copy"])
            .args(if stereo { STEREO } else { COPY })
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
                return Err(t("alreadyPreparing").into());
            }
            *running = Some(child);
        }
        // Ends when FFmpeg does, also if it is cancelled.
        for line in BufReader::new(progress.ok_or(message)?)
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
            return Err(message.into());
        }
        Ok(Some(Prepared {
            path,
            stereo,
            _dir: dir,
        }))
    }
}

/// FFmpeg writing files to a temporary folder. Dropping it stops FFmpeg and deletes them.
pub struct Job {
    ffmpeg: Mutex<Child>,
    dir: TempDir,
}

impl Job {
    /// Subtitles as WebVTT. One run for all the tracks, since each run reads the whole video.
    pub fn subtitles(video: &Path, tracks: &[Track], name: &str) -> Option<Self> {
        let dir = TempDir::new(name).ok()?;
        let mut command = tool("ffmpeg")?;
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

    /// Reads a subtitle, waiting for FFmpeg to finish.
    pub fn read(&self, index: usize) -> std::io::Result<Vec<u8>> {
        self.ffmpeg.lock().unwrap().wait()?;
        std::fs::read(self.dir.0.join(format!("{index}.vtt")))
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        if let Ok(ffmpeg) = self.ffmpeg.get_mut() {
            let _ = ffmpeg.kill();
            let _ = ffmpeg.wait();
        }
    }
}

#[cfg(test)]
pub mod tests;
