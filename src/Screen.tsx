import type { MediaInfo } from './api';
import { Icon } from './Icon';

/** A small TV showing what is being cast. */
export function Screen({ media }: { media: MediaInfo }) {
  return (
    <div className="screen" aria-hidden="true">
      <Icon name={media.mime.startsWith('audio/') ? 'audio' : 'tv'} />
      {media.mime.startsWith('image/') && <img src={media.url} alt="" />}
      {media.mime.startsWith('video/') && (
        <video src={`${media.url}#t=1`} preload="metadata" muted />
      )}
    </div>
  );
}
