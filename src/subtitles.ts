import { currentLanguage, t } from './language';

/** `it` becomes "Italiano", also before a title; anything else stays as it is. */
export const subtitleName = (label: string): string => {
  if (!label) return t('default');
  const [language, ...title] = label.split(' · ');
  if (title.length) return `${subtitleName(language)} · ${title.join(' · ')}`;
  if (label === 'und') return t('unknownLanguage');
  if (!/^[a-z]{2,3}(-[a-z]+)?$/i.test(label)) return label;
  const languages = new Intl.DisplayNames(currentLanguage(), {
    type: 'language',
  });
  const name = languages.of(label) ?? label;
  return name[0].toUpperCase() + name.slice(1);
};
