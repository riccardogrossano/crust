import { useState } from 'react';
import type { MediaInfo, Part } from './api';
import { Slider } from './Slider';
import { useThumbnail } from './thumbnail';
import { t } from './language';

const MARGIN = 0.02;

interface SeekBarProps {
  media: MediaInfo;
  /** What is already on this computer, when not all of it. */
  parts?: Part[];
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
  parts,
  value,
  duration,
  disabled,
  onCommit,
}: SeekBarProps) {
  const [pointed, setPointed] = useState<number>();
  // Time and bytes do not match exactly, hence the margin: Rust refuses the wrong frames.
  const here =
    !parts ||
    (pointed !== undefined &&
      parts.some(
        ([start, end]) =>
          pointed / duration > start - MARGIN &&
          pointed / duration < end + MARGIN,
      ));
  const thumbnail = useThumbnail(
    media.downloading ? duration : media.duration,
    here ? pointed : undefined,
  );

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
      parts={parts}
      bubble={
        pointed !== undefined && (
          <>
            {here && thumbnail && <img src={thumbnail} alt="" />}
            {clock(pointed)}
          </>
        )
      }
    />
  );
}
