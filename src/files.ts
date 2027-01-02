import { currentLanguage, t } from './language';

const EXTENSIONS = {
  video: ['mp4', 'm4v', 'mov', 'webm', 'mkv'],
  audio: ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp'],
};

export const SUPPORTED = Object.values(EXTENSIONS).flat();

const extension = (path: string) => path.split('.').pop()!.toLowerCase();

export const isSupported = (path: string) =>
  SUPPORTED.includes(extension(path));

/** Files inside a torrent have an address made by Rust instead of a path. */
export const isTorrent = (path: string) => path.startsWith('torrent:');

/** The ones macOS plays by itself, since AirPlay takes nothing else. */
export const isAirPlayFormat = (path: string) =>
  !['mkv', 'webm', 'ogg', ...EXTENSIONS.image].includes(extension(path));

/** The message for files that cannot be used, with their extensions. */
export const unsupported = (paths: string[]) => {
  const names = paths.filter(path => fileName(path).includes('.'));
  const extensions = [...new Set(names.map(extension))]
    .join(', ')
    .toUpperCase();
  return `${t('unsupported')}${extensions && ` (${extensions})`}`;
};

export const fileName = (path: string) => path.split(/[\\/]/).pop()!;

export const fileType = (path: string) => {
  if (EXTENSIONS.audio.includes(extension(path))) return 'audio';
  return EXTENSIONS.image.includes(extension(path)) ? 'image' : 'video';
};

export const fileSize = (bytes: number) => {
  const [value, unit] =
    bytes >= 1e9 ? [bytes / 1e9, 'GB'] : [bytes / 1e6, 'MB'];
  return `${value.toLocaleString(currentLanguage(), { maximumFractionDigits: 1 })} ${unit}`;
};
