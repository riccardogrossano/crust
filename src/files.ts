const EXTENSIONS = {
  video: ['mp4', 'm4v', 'mov', 'webm', 'mkv'],
  audio: ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp'],
};

export const SUPPORTED = Object.values(EXTENSIONS).flat();

const extension = (path: string) => path.split('.').pop()!.toLowerCase();

export const isSupported = (path: string) =>
  SUPPORTED.includes(extension(path));

export const fileName = (path: string) => path.split(/[\\/]/).pop()!;

export const fileType = (path: string) => {
  if (EXTENSIONS.audio.includes(extension(path))) return 'audio';
  return EXTENSIONS.image.includes(extension(path)) ? 'image' : 'video';
};
