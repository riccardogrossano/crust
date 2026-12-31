import { getMissing } from './api';

export interface Recent {
  path: string;
  /** Where a video was left, in seconds. */
  time: number;
}

const KEY = 'history';
const LIMIT = 20;

const read = (): Recent[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved
      .map(item => (typeof item === 'string' ? { path: item, time: 0 } : item))
      .filter(
        item =>
          typeof item?.path === 'string' &&
          Number.isFinite(item.time as number),
      );
  } catch {
    return [];
  }
};

const write = (recents: Recent[]) =>
  localStorage.setItem(KEY, JSON.stringify(recents));

/** Moves a file to the top, and returns where it was left. */
export const remember = (path: string) => {
  const recents = read();
  const time = recents.find(item => item.path === path)?.time ?? 0;
  const others = recents.filter(item => item.path !== path);
  write([{ path, time }, ...others].slice(0, LIMIT));
  return time;
};

export const rememberTime = (path: string, time: number) =>
  write(read().map(item => (item.path === path ? { path, time } : item)));

export const clearHistory = () => localStorage.removeItem(KEY);

/** The files opened before, the last one first. Forgets those that no longer exist. */
export const loadHistory = async () => {
  const missing = await getMissing(read().map(({ path }) => path));
  // Read again, since a file may have been opened meanwhile.
  const existing = read().filter(({ path }) => !missing.includes(path));
  write(existing);
  return existing;
};
