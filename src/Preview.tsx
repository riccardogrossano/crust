import { useEffect, useRef, useState } from 'react';
import type { MediaInfo } from './api';

// WebKit-only API: it opens the system AirPlay menu. Other webviews lack it, so the button stays hidden.
interface AirPlayVideo extends HTMLVideoElement {
  webkitShowPlaybackTargetPicker?: () => void;
}

export function Preview({ media }: { media: MediaInfo }) {
  const video = useRef<AirPlayVideo>(null);
  const [airPlay, setAirPlay] = useState(false);
  const [unplayable, setUnplayable] = useState(false);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const update = (event: Event) =>
      setAirPlay(
        (event as Event & { availability?: string }).availability ===
          'available',
      );
    element.addEventListener('webkitplaybacktargetavailabilitychanged', update);
    return () =>
      element.removeEventListener(
        'webkitplaybacktargetavailabilitychanged',
        update,
      );
  }, []);

  if (media.mime.startsWith('image/'))
    return <img src={media.url} alt={media.name} />;

  return (
    <div className="stack">
      <video
        ref={video}
        src={media.url}
        aria-label={media.name}
        controls
        x-webkit-airplay="allow"
        onError={() => setUnplayable(true)}
      />
      {unplayable && (
        <p className="hint">
          Formato non riproducibile qui né via AirPlay. Il Chromecast potrebbe
          comunque supportarlo.
        </p>
      )}
      {airPlay && !unplayable && (
        <button
          onClick={() => video.current?.webkitShowPlaybackTargetPicker?.()}
        >
          Trasmetti con AirPlay
        </button>
      )}
    </div>
  );
}
