import type { MediaInfo } from './api';
import { t } from './language';
import { Select, Unavailable } from './Select';
import { subtitleName } from './subtitles';

interface AudioSelectProps {
  media: MediaInfo;
  disabled: boolean;
  onChange: (track: number) => void;
}

/** Any track but the first needs a prepared copy: Chromecast cannot switch by itself. */
export function AudioSelect({ media, disabled, onChange }: AudioSelectProps) {
  if (media.downloading && media.mime.startsWith('video/'))
    return <Unavailable label="Audio" reason={t('whenComplete')} />;
  if (media.audio.length < 2) return null;
  return (
    <Select
      label="Audio"
      value={String(media.prepared ?? 0)}
      disabled={disabled}
      onChange={value => onChange(Number(value))}
    >
      {media.audio.map((name, i) => (
        <option key={i} value={i}>
          {subtitleName(name)}
        </option>
      ))}
    </Select>
  );
}
