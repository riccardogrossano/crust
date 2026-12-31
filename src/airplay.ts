import type { Action, Device, Playback } from './api';

// WebKit-only: AirPlay sends what a video element plays, so there is one, never shown.
interface AirPlayVideo extends HTMLVideoElement {
  webkitShowPlaybackTargetPicker?: () => void;
  webkitCurrentPlaybackTargetIsWireless?: boolean;
}

export const AIRPLAY: Device = {
  id: 'airplay',
  name: 'AirPlay',
  kind: 'airplay',
};

const video: AirPlayVideo = document.createElement('video');
video.className = 'airplay';
video.preload = 'metadata';
video.setAttribute('x-webkit-airplay', 'allow');
video.setAttribute('aria-hidden', 'true');
document.body.append(video);

/** Opens a file without playing it, so that macOS looks for AirPlay TVs. */
export const setAirPlayFile = (url?: string) => {
  if (!url) {
    video.removeAttribute('src');
    video.load();
  } else if (video.getAttribute('src') !== url) video.src = url;
};

export const watchAirPlay = (
  onFound: (found: boolean) => void,
  onConnected: () => void,
) => {
  const found = (event: Event) =>
    onFound(
      (event as Event & { availability?: string }).availability === 'available',
    );
  const changed = () => {
    if (isAirPlayConnected()) onConnected();
    // Otherwise the Mac would go on playing by itself, with no picture.
    else video.pause();
  };
  const target = 'webkitcurrentplaybacktargetiswirelesschanged';
  video.addEventListener('webkitplaybacktargetavailabilitychanged', found);
  video.addEventListener(target, changed);
  return () => {
    video.removeEventListener('webkitplaybacktargetavailabilitychanged', found);
    video.removeEventListener(target, changed);
  };
};

export const isAirPlayConnected = () =>
  !!video.webkitCurrentPlaybackTargetIsWireless;

/** Opens the menu of macOS. `onConnected` follows if the user picks a TV. */
export const showAirPlayMenu = () => video.webkitShowPlaybackTargetPicker?.();

export const airPlayLoad = async (url: string, start: number) => {
  setAirPlayFile(url);
  if (video.readyState < HTMLMediaElement.HAVE_METADATA)
    await new Promise((resolve, reject) => {
      video.addEventListener('loadedmetadata', resolve, { once: true });
      video.addEventListener(
        'error',
        () => reject('Il Mac non riesce ad aprire questo file.'),
        { once: true },
      );
    });
  video.currentTime = start;
  await video.play();
};

/** Null when the TV is no longer connected. */
export const airPlayStatus = (): Playback | null =>
  isAirPlayConnected()
    ? {
        finished: video.ended,
        paused: video.paused,
        time: video.currentTime,
        duration: Number.isFinite(video.duration) ? video.duration : null,
        volume: video.volume,
        muted: video.muted,
        speed: null,
      }
    : null;

export const airPlayControl = async (action: Action) => {
  if (action === 'play') await video.play();
  else if (action === 'pause') video.pause();
  else if (action === 'stop') {
    const url = video.src;
    video.pause();
    setAirPlayFile();
    setAirPlayFile(url);
  } else if ('seek' in action) video.currentTime = action.seek;
  else if ('volume' in action) video.volume = action.volume;
  else if ('mute' in action) video.muted = action.mute;
  return true;
};
