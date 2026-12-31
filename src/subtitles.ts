const languages = new Intl.DisplayNames('it', { type: 'language' });

/** `it` becomes "italiano"; anything that is not a language code stays as it is. */
export const subtitleName = (label: string) => {
  if (!label) return 'Predefiniti';
  if (!/^[a-z]{2,3}(-[a-z]+)?$/i.test(label)) return label;
  const name = languages.of(label) ?? label;
  return name[0].toUpperCase() + name.slice(1);
};
