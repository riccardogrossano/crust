import { invoke } from '@tauri-apps/api/core';

export interface Device {
  id: string;
  name: string;
  ip: string;
  port: number;
}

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
  speed: number;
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
export const castLoad = ({ ip, port }: Device, subtitle: number | null) =>
  invoke<void>('cast_load', { ip, port, subtitle });
export const castStatus = ({ ip, port }: Device) =>
  invoke<Playback | null>('cast_status', { ip, port });
export const castControl = ({ ip, port }: Device, action: Action) =>
  invoke<void>('cast_control', { ip, port, action });
