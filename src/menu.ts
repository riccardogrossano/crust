import { listen } from '@tauri-apps/api/event';
import { useEffect, useRef } from 'react';

/** Ids of the items in menu.rs that the page acts on. */
type Item =
  | 'open'
  | 'settings'
  | 'update'
  | 'play'
  | 'back'
  | 'forward'
  | 'previous'
  | 'next'
  | 'mute'
  | 'stop';

/** Runs what matches the item chosen in the native menu. */
export function useMenu(actions: Partial<Record<Item, () => void>>) {
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });
  useEffect(() => {
    const unlisten = listen<Item>('menu', ({ payload }) =>
      latest.current[payload]?.(),
    );
    unlisten.catch(console.warn);
    return () => void unlisten.then(stop => stop());
  }, []);
}
