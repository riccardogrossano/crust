import { invoke } from '@tauri-apps/api/core';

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
export const castLoad = (device: Device, subtitle: number | null) =>
  invoke<void>('cast_load', { device, subtitle });
export const castStatus = (device: Device) =>
  invoke<Playback | null>('cast_status', { device });
export const castControl = (device: Device, action: Action) =>
  invoke<void>('cast_control', { device, action });
