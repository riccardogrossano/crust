import { useEffect, useState, type RefObject } from 'react';
import type { MediaInfo } from './api';
import { Icon } from './Icon';

// WebKit-only API: it opens the system AirPlay menu. Other webviews lack it, so AirPlay is not offered.
export interface AirPlayVideo extends HTMLVideoElement {
  webkitShowPlaybackTargetPicker?: () => void;
}

interface PreviewProps {
  media: MediaInfo;
  video: RefObject<AirPlayVideo | null>;
  onAirPlay: (available: boolean) => void;
}

export function Preview({ media, video, onAirPlay }: PreviewProps) {
  const [unplayable, setUnplayable] = useState(false);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const update = (event: Event) =>
      onAirPlay(
        (event as Event & { availability?: string }).availability ===
          'available',
      );
    element.addEventListener('webkitplaybacktargetavailabilitychanged', update);
    return () => {
      element.removeEventListener(
        'webkitplaybacktargetavailabilitychanged',
        update,
      );
      onAirPlay(false);
    };
  }, [video, onAirPlay, unplayable]);

  if (media.mime.startsWith('image/'))
    return <img className="media" src={media.url} alt={media.name} />;

  if (unplayable)
    return (
      <div className="media placeholder">
        <Icon name="tv" />
        <p>
          Formato non riproducibile qui né via AirPlay. La TV potrebbe comunque
          supportarlo: se via Chromecast non parte, scegli DLNA.
        </p>
      </div>
    );

  return (
    <video
      ref={video}
      className={media.mime.startsWith('audio/') ? 'media audio' : 'media'}
      src={media.url}
      aria-label={media.name}
      controls
      x-webkit-airplay="allow"
      onError={() => setUnplayable(true)}
    />
  );
}
