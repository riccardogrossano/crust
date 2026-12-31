import { Select } from './Select';
import { subtitleName } from './subtitles';

const ADD = 'add';

interface SubtitleSelectProps {
  subtitles: string[];
  value: number | null;
  disabled: boolean;
  onChange: (subtitle: number | null) => void;
  /** Without it, only the subtitles already there can be chosen. */
  onAdd?: () => void;
}

export function SubtitleSelect({
  subtitles,
  value,
  disabled,
  onChange,
  onAdd,
}: SubtitleSelectProps) {
  return (
    <Select
      label="Sottotitoli"
      value={String(value ?? '')}
      disabled={disabled}
      onChange={chosen => {
        if (chosen === ADD) onAdd?.();
        else onChange(chosen === '' ? null : Number(chosen));
      }}
    >
      <option value="">Nessuno</option>
      {subtitles.map((name, i) => (
        <option key={i} value={i}>
          {subtitleName(name)}
        </option>
      ))}
      {onAdd && <option value={ADD}>Scegli un file…</option>}
    </Select>
  );
}
