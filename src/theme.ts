import { getCurrentWindow } from '@tauri-apps/api/window';

const KEY = 'theme';
const system = matchMedia('(prefers-color-scheme: dark)');

export type Theme = 'light' | 'dark';

/** Null to follow the computer. */
export const themeChoice = () => {
  const saved = localStorage.getItem(KEY);
  return saved === 'light' || saved === 'dark' ? saved : null;
};

const paint = () => {
  const automatic = system.matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = themeChoice() ?? automatic;
};

const apply = () => {
  paint();
  // Also for the frame of the window and the menus of the system.
  getCurrentWindow().setTheme(themeChoice()).catch(console.warn);
};

/** To be called before the first render. */
export const startTheme = () => {
  // On a Mac the page goes under the buttons of the window.
  const mac = navigator.userAgent.includes('Mac');
  document.documentElement.classList.toggle('mac', mac);
  system.addEventListener('change', paint);
  apply();
};

export const chooseTheme = (theme: Theme | null) => {
  if (theme) localStorage.setItem(KEY, theme);
  else localStorage.removeItem(KEY);
  apply();
};
