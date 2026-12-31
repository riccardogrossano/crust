import { useState, type CSSProperties } from 'react';

interface SliderProps {
  label: string;
  value: number;
  max: number;
  step: number;
  format: (value: number) => string;
  disabled: boolean;
  onCommit: (value: number) => Promise<void>;
}

export function Slider({
  label,
  value,
  max,
  step,
  format,
  disabled,
  onCommit,
}: SliderProps) {
  const [dragging, setDragging] = useState<number>();
  const shown = dragging ?? value;

  // React's onChange fires while dragging; the native event fires once, on release.
  const commitOnRelease = (input: HTMLInputElement | null) => {
    const commit = () =>
      void onCommit(input!.valueAsNumber).finally(() => setDragging(undefined));
    input?.addEventListener('change', commit);
    return () => input?.removeEventListener('change', commit);
  };

  return (
    <div className="slider">
      <input
        ref={commitOnRelease}
        type="range"
        min={0}
        max={max}
        step={step}
        value={shown}
        aria-label={label}
        aria-valuetext={format(shown)}
        disabled={disabled}
        style={{ '--fill': `${(shown / max) * 100}%` } as CSSProperties}
        onChange={event => setDragging(event.target.valueAsNumber)}
      />
      <span>{format(shown)}</span>
    </div>
  );
}
