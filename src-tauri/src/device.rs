use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{Arc, Mutex},
    time::Instant,
};

use serde::{Deserialize, Serialize};

use crate::language::t;

pub fn no_answer() -> String {
    t("noAnswer").into()
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    #[serde(flatten)]
    pub protocol: Protocol,
}

/// In order of preference: the first one is offered by default.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Protocol {
    Chromecast {
        /// No screen. First, so that TVs come before.
        speaker: bool,
        ip: IpAddr,
        port: u16,
    },
    #[serde(rename_all = "camelCase")]
    Dlna {
        ip: IpAddr,
        av_transport: String,
        rendering_control: String,
    },
}

pub type Devices = Arc<Mutex<HashMap<String, Device>>>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Play,
    Pause,
    Seek(f32),
    Stop,
    Volume(f32),
    Mute(bool),
    Speed(f32),
    /// Position in the list of subtitles sent with the media, or none.
    Subtitle(Option<usize>),
}

#[derive(Serialize)]
pub struct Playback {
    /// The device still holds our media, but reached its end.
    pub finished: bool,
    pub paused: bool,
    pub time: f32,
    pub duration: Option<f32>,
    pub volume: Option<f32>,
    pub muted: bool,
    /// None when the device cannot change it.
    pub speed: Option<f32>,
}

pub fn check(deadline: Instant) -> Result<(), String> {
    if Instant::now() < deadline {
        Ok(())
    } else {
        Err(no_answer())
    }
}
