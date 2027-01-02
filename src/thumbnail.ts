import { useEffect, useRef, useState } from 'react';
import { getThumbnail } from './api';

/** Frames kept for each video: enough to be precise, few enough to be reused. */
const FRAMES = 600;

/** The address of a frame near `time`, if any. Keeps the last one until the next is ready. */
export function useThumbnail(duration: number, time?: number, width = 320) {
  const [url, setUrl] = useState<string>();
  const cache = useRef(new Map<number, string>());
  const step = duration / FRAMES;
  const frame = time === undefined ? undefined : Math.round(time / step);

  useEffect(() => {
    const frames = cache.current;
    return () => {
      frames.forEach(URL.revokeObjectURL);
      frames.clear();
    };
  }, []);

  useEffect(() => {
    if (frame === undefined || !step) return;
    const ready = cache.current.get(frame);
    if (ready) return setUrl(ready);
    let active = true;
    // Only where the pointer slows down, not for every point it crosses.
    const timer = setTimeout(async () => {
      const image = await getThumbnail(frame * step, width).catch(
        () => undefined,
      );
      if (!active) return;
      if (!image?.byteLength) return setUrl(undefined);
      const created = URL.createObjectURL(new Blob([image]));
      cache.current.set(frame, created);
      setUrl(created);
    }, 60);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [frame, step, width]);

  return url;
}
