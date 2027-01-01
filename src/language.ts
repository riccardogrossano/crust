import { invoke } from '@tauri-apps/api/core';
import de from '../locales/de.json';
import en from '../locales/en.json';
import es from '../locales/es.json';
import fr from '../locales/fr.json';
import it from '../locales/it.json';

type Texts = typeof en;

// A new language also goes in language.rs and Info.plist.
const TEXTS = { it, en, es, fr, de } satisfies Record<string, Texts>;

interface Language {
  current: keyof typeof TEXTS;
  /** Null to follow the computer. */
  choice: string | null;
}

/** Code and name of each one. */
export const LANGUAGES = Object.entries(TEXTS).map(
  ([code, { languageName }]) => [code, languageName],
);

// Rust decides, so that the menu and its messages are in the same language.
let language: Language = { current: 'en', choice: null };

const use = (next: Language) => {
  language = next;
  document.documentElement.lang = next.current;
};

/** To be called before the first render. */
export const loadLanguage = async () => use(await invoke<Language>('language'));

/** What is on screen changes at the next render. */
export const chooseLanguage = async (choice: string | null) =>
  use(await invoke<Language>('set_language', { choice }));

export const currentLanguage = () => language.current;
export const languageChoice = () => language.choice;

/** The text with that key; `{name}` in it becomes the value of `name`. */
export const t = (key: keyof Texts, values: Record<string, string> = {}) =>
  TEXTS[language.current][key].replace(
    /\{(\w+)\}/g,
    (match, name: string) => values[name] ?? match,
  );
