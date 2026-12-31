import { Channel, invoke } from '@tauri-apps/api/core';

/** Rust also sends the addresses it needs, so always pass the whole object back. */
export interface Device {
  id: string;
  name: string;
  kind: 'chromecast' | 'dlna';
}

export const KINDS = { chromecast: 'Chromecast', dlna: 'DLNA' };

export interface MediaInfo {
  name: string;
  mime: string;
  url: string;
  /** Language suffix or file name of each one; empty when the file has no suffix. */
  subtitles: string[];
  /** Audio tracks of a video; empty without FFmpeg. */
  audio: string[];
  /** The audio track of the stereo copy in use, or null for the original file. */
  prepared: number | null;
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

export const getDevices = () => invoke<Device[]>('devices');
export const shareFile = (path: string) =>
  invoke<MediaInfo>('share_file', { path });
export const addSubtitle = (path: string) =>
  invoke<string[]>('add_subtitle', { path });
/** Null means cancelled. Without a track it goes back to the original file. */
export const prepareAudio = (
  track: number | null,
  onProgress: (progress: number) => void,
) =>
  invoke<MediaInfo | null>('prepare_audio', {
    track,
    onProgress: new Channel<number>(onProgress),
  });
export const cancelPrepare = () => invoke<void>('cancel_prepare');
export const castLoad = (device: Device, subtitle: number | null, start = 0) =>
  invoke<void>('cast_load', { device, subtitle, start });
export const castStatus = (device: Device) =>
  invoke<Playback | null>('cast_status', { device });
/** False when the TV cannot change the speed of this media. */
export const castControl = (device: Device, action: Action) =>
  invoke<boolean>('cast_control', { device, action });
