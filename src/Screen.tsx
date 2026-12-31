import type { MediaInfo } from './api';
import { fileType } from './files';
import { Icon } from './Icon';
import { useThumbnail } from './thumbnail';

/** A small TV with a still of the file. */
export function Screen({ media, on }: { media: MediaInfo; on: boolean }) {
  // Not the very beginning, which is often black.
  const still = useThumbnail(media.duration, media.duration / 10);
  const picture = media.mime.startsWith('image/') ? media.url : still;
  return (
    <div className={on ? 'screen on' : 'screen'} aria-hidden="true">
      <Icon name={fileType(media.name)} />
      {picture && <img src={picture} alt="" />}
    </div>
  );
}
