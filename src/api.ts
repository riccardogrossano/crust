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
}

export interface Playback {
  paused: boolean;
  time: number;
  duration: number | null;
}

export type Action = 'play' | 'pause' | 'stop' | { seek: number };

export const getDevices = () => invoke<Device[]>('devices');
export const shareFile = (path: string) =>
  invoke<MediaInfo>('share_file', { path });
export const castLoad = ({ ip, port }: Device) =>
  invoke<void>('cast_load', { ip, port });
export const castStatus = ({ ip, port }: Device) =>
  invoke<Playback | null>('cast_status', { ip, port });
export const castControl = ({ ip, port }: Device, action: Action) =>
  invoke<void>('cast_control', { ip, port, action });
