import { Channel, invoke } from '@tauri-apps/api/core';
import { airPlayControl, airPlayLoad, airPlayStatus } from './airplay';

/** Rust also sends the addresses it needs, so always pass the whole object back. */
export interface Device {
  id: string;
  name: string;
  kind: 'chromecast' | 'dlna' | 'airplay';
  /** A Chromecast without a screen. */
  speaker?: boolean;
}

export const KINDS = {
  chromecast: 'Chromecast',
  dlna: 'DLNA',
  airplay: 'AirPlay',
};

export const deviceName = ({ name, kind }: Device) =>
  kind === 'airplay' ? name : `${name} via ${KINDS[kind]}`;

export interface MediaInfo {
  name: string;
  mime: string;
  url: string;
  /** In seconds, or 0 when unknown. */
  duration: number;
  /** Language suffix or file name of each one; empty when the file has no suffix. */
  subtitles: string[];
  /** Audio tracks of a video; empty without FFmpeg. */
  audio: string[];
  /** The audio track of the copy in use, or null for the original file. */
  prepared: number | null;
  /** Whether that copy is in stereo, so that TVs can change its speed. */
  stereo: boolean;
  /** Part of a torrent still arriving: until it is complete, what is inside is unknown. */
  downloading: boolean;
}

export interface Playback {
  finished: boolean;
  paused: boolean;
  time: number;
  duration: number | null;
  volume: number | null;
  muted: boolean;
  /** Null when the device cannot change it. */
  speed: number | null;
}

export type Action =
  | 'play'
  | 'pause'
  | 'stop'
  | { seek: number }
  | { volume: number }
  | { mute: boolean }
  | { speed: number }
  | { subtitle: number | null };

export interface TorrentFile {
  /** To be used like the path of any other file. */
  path: string;
  size: number;
}

export interface Download {
  /** From 0 to 1. */
  done: number;
  /** In bytes per second. */
  speed: number;
  /** How many are sending now. */
  senders: number;
  /** Start and end of those already here, as fractions of the file, in order. */
  parts: Part[];
  /** Whether the rest is on its way too, not only what is being watched. */
  whole: boolean;
}

export type Part = [number, number];

export const getDevices = () => invoke<Device[]>('devices');
export const getMissing = (paths: string[]) =>
  invoke<string[]>('missing_files', { paths });
export const shareFile = (path: string) =>
  invoke<MediaInfo>('share_file', { path });
/** `source` is a magnet link or the path of a `.torrent` file. */
export const listTorrent = (source: string) =>
  invoke<TorrentFile[]>('list_torrent', { source });
/** For the torrent `path` is in: whole files, or only what is about to be watched. */
export const setWholeTorrent = (path: string, whole: boolean) =>
  invoke<void>('set_whole_torrent', { path, whole });
/** Null when the shared file does not come from a torrent. */
export const getDownload = () => invoke<Download | null>('torrent_progress');
/** How many are sending a file that is not ready yet. */
export const getSenders = (path: string) =>
  invoke<number>('torrent_senders', { path });
/** Leaves the network and deletes the files. */
export const closeTorrents = () => invoke<void>('close_torrents');
export const addSubtitle = (path: string) =>
  invoke<string[]>('add_subtitle', { path });
/** Null means cancelled. Without a track it goes back to the original file. */
export const prepareAudio = (
  track: number | null,
  stereo: boolean,
  onProgress: (progress: number) => void,
) =>
  invoke<MediaInfo | null>('prepare_audio', {
    track,
    stereo,
    onProgress: new Channel<number>(onProgress),
  });
/** A JPEG, empty when there is none. */
export const getThumbnail = (time: number, width: number) =>
  invoke<ArrayBuffer>('thumbnail', { time, width });
export const keepAwake = (on: boolean) => invoke<void>('keep_awake', { on });
export const enablePlaybackMenu = (on: boolean) =>
  invoke<void>('enable_playback_menu', { on });
export const cancelPrepare = () => invoke<void>('cancel_prepare');
/** The newer version that can be installed, if any. */
export const checkUpdate = () => invoke<string | null>('check_update');
/** Restarts the app when done. */
export const installUpdate = (onProgress: (progress: number) => void) =>
  invoke<void>('install_update', {
    onProgress: new Channel<number>(onProgress),
  });
// AirPlay lives in the page, the other devices in Rust.
export const castLoad = (
  device: Device,
  media: MediaInfo,
  subtitle: number | null,
  start: number,
) =>
  device.kind === 'airplay'
    ? airPlayLoad(media.url, start)
    : invoke<void>('cast_load', { device, subtitle, start });
export const castStatus = async (device: Device) =>
  device.kind === 'airplay'
    ? airPlayStatus()
    : invoke<Playback | null>('cast_status', { device });
/** False when the TV cannot change the speed of this media. */
export const castControl = (device: Device, action: Action) =>
  device.kind === 'airplay'
    ? airPlayControl(action)
    : invoke<boolean>('cast_control', { device, action });
