import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';

interface SliderProps {
  label: string;
  value: number;
  max: number;
  step: number;
  format: (value: number) => string;
  disabled: boolean;
  onCommit: (value: number) => Promise<void>;
  /** The value under the pointer or being chosen, if any. */
  onPoint?: (value?: number) => void;
  /** Stretches of the bar to highlight, as fractions of it, in order. */
  parts?: [number, number][];
  /** Shown above the pointed value. */
  bubble?: ReactNode;
}

/** Same as the width of the thumb in the style sheet: its center stops at half of it. */
const THUMB = 16;

const highlight = (parts: [number, number][]) => {
  const stops = parts.flatMap(([start, end]) => [
    `transparent ${start * 100}%`,
    `var(--ready) ${start * 100}%`,
    `var(--ready) ${end * 100}%`,
    `transparent ${end * 100}%`,
  ]);
  return `linear-gradient(to right, ${stops.join(', ') || 'transparent, transparent'})`;
};

export function Slider({
  label,
  value,
  max,
  step,
  format,
  disabled,
  onCommit,
  onPoint,
  parts = [],
  bubble,
}: SliderProps) {
  const [dragging, setDragging] = useState<number>();
  const [pointed, setPointed] = useState(0);
  const committing = useRef(false);
  const shown = dragging ?? value;

  // Released where it was, there is no change event: without this it would stay there, whatever
  // the TV says. That event comes right after the pointer is released, hence the wait.
  const isDragging = dragging !== undefined;
  useEffect(() => {
    if (!isDragging) return;
    const release = () =>
      setTimeout(() => committing.current || setDragging(undefined));
    window.addEventListener('pointerup', release);
    return () => window.removeEventListener('pointerup', release);
  }, [isDragging]);

  const point = (next?: number) => {
    if (next !== undefined) setPointed(next);
    onPoint?.(next);
  };

  const follow = (event: PointerEvent<HTMLInputElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientX - left - THUMB / 2) / (width - THUMB);
    const pointed = Math.min(Math.max(fraction, 0), 1) * max;
    point(Math.min(Math.round(pointed / step) * step, max));
  };

  // React's onChange fires while dragging; the native event fires once, on release.
  const commitOnRelease = (input: HTMLInputElement | null) => {
    const commit = () => {
      committing.current = true;
      void onCommit(input!.valueAsNumber).finally(() => {
        committing.current = false;
        setDragging(undefined);
      });
    };
    input?.addEventListener('change', commit);
    return () => input?.removeEventListener('change', commit);
  };

  return (
    <div
      className="slider"
      style={
        {
          '--fill': `${(shown / max) * 100}%`,
          '--parts': highlight(parts),
          '--pointed': pointed / max,
        } as CSSProperties
      }
    >
      <div className="track">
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
          onPointerMove={onPoint && follow}
          onPointerLeave={() => point()}
          onBlur={() => point()}
          onChange={event => {
            setDragging(event.target.valueAsNumber);
            point(event.target.valueAsNumber);
          }}
        />
        {bubble && (
          <div className="bubble" aria-hidden="true">
            {bubble}
          </div>
        )}
      </div>
      <span>{format(shown)}</span>
    </div>
  );
}
