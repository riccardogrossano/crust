import { useState } from 'react';
import type { MediaInfo } from './api';
import { Slider } from './Slider';
import { useThumbnail } from './thumbnail';
import { t } from './language';

interface SeekBarProps {
  media: MediaInfo;
  value: number;
  /** In seconds, as the TV reports it or as read from the file. */
  duration: number;
  disabled: boolean;
  onCommit: (value: number) => Promise<void>;
}

export const clock = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(seconds < 3600 ? 14 : 11, 19);

/** The position in the video, with the frame under the pointer above it. */
export function SeekBar({
  media,
  value,
  duration,
  disabled,
  onCommit,
}: SeekBarProps) {
  const [pointed, setPointed] = useState<number>();
  const thumbnail = useThumbnail(media.duration, pointed);

  return (
    <Slider
      label={t('position')}
      value={value}
      max={duration}
      step={1}
      format={time => `${clock(time)} / ${clock(duration)}`}
      disabled={disabled}
      onCommit={onCommit}
      onPoint={setPointed}
      bubble={
        pointed !== undefined && (
          <>
            {thumbnail && <img src={thumbnail} alt="" />}
            {clock(pointed)}
          </>
        )
      }
    />
  );
}
