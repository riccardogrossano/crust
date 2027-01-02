import type { MediaInfo, Part } from './api';
import { fileType } from './files';
import { Icon } from './Icon';
import { useThumbnail } from './thumbnail';

const WIDTH = 960;

interface ScreenProps {
  media: MediaInfo;
  on: boolean;
  /** Where the video is, in seconds. */
  time: number;
  /** As the TV reports it, or as read from the file. */
  duration: number;
  /** What is already here of a file still arriving. */
  parts?: Part[];
}

/** What is on the TV. */
export function Screen({ media, on, time, duration, parts }: ScreenProps) {
  // Not the very beginning, which is often black. Of a file still arriving, as far as it goes:
  // in steps, since each one is a frame to extract.
  const here = media.downloading ? (parts?.[0]?.[1] ?? 0) * 0.7 : 1;
  const first = (Math.floor(Math.min(here, 0.1) * 100) / 100) * duration;
  const still = useThumbnail(duration, time || first, WIDTH);
  const picture = media.mime.startsWith('image/') ? media.url : still;
  return (
    <div className={on ? 'screen on' : 'screen'} aria-hidden="true">
      <Icon name={fileType(media.name)} />
      {picture && <img src={picture} alt="" />}
    </div>
  );
}
