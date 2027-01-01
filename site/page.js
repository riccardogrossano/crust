// Loaded in the head, so the right language shows from the start. Without it the page is in
// English and every download leads to the releases on GitHub.
const root = document.documentElement;
const TITLES = {
  en: 'Crust: your videos, on your TV',
  it: 'Crust: i tuoi video, sulla TV',
};

const show = language => {
  root.lang = language;
  document.title = TITLES[language];
};
const saved = localStorage.getItem('language');
show(saved ?? (/^it\b/i.test(navigator.language) ? 'it' : 'en'));

/** The files for the system of the visitor, the most likely first. */
const system = () => {
  const agent = navigator.userAgent;
  // An iPad says it is a Mac.
  if (
    /Android|iPhone|iPad/.test(agent) ||
    (navigator.maxTouchPoints > 2 && /Mac/.test(agent))
  )
    return [];
  // Browsers do not say which chip a Mac has.
  if (/Mac/.test(agent)) return ['aarch64.dmg', 'x64.dmg'];
  if (/Windows/.test(agent)) return ['x64-setup.exe'];
  return [];
};

const LABELS = {
  'aarch64.dmg': ['Scarica per Mac Apple', 'Download for Apple Mac'],
  'x64.dmg': ['Mac con chip Intel', 'Mac with Intel chip'],
  'x64-setup.exe': ['Scarica per Windows', 'Download for Windows'],
};

document.addEventListener('DOMContentLoaded', async () => {
  const button = document.getElementById('language');
  button.hidden = false;
  button.addEventListener('click', () => {
    const next = root.lang === 'it' ? 'en' : 'it';
    localStorage.setItem('language', next);
    show(next);
  });

  // Offline or over the limit of GitHub, the links already in the page still work.
  const answer = await fetch(
    'https://api.github.com/repos/riccardogrossano/crust/releases/latest',
  );
  if (!answer.ok) return;
  const { tag_name, assets } = await answer.json();
  const address = ending =>
    assets.find(({ name }) => name.endsWith(ending))?.browser_download_url;

  const version = document.getElementById('version');
  version.lastElementChild.textContent = `${tag_name.slice(1)}.`;
  version.hidden = false;
  for (const link of document.querySelectorAll('[data-file]'))
    link.href = address(link.dataset.file) ?? link.href;

  const files = system().filter(address);
  if (!files.length) return;
  const links = files.map((file, i) => {
    const link = document.createElement('a');
    link.className = i ? 'button' : 'button primary';
    link.href = address(file);
    ['it', 'en'].forEach((language, l) => {
      const label = document.createElement('span');
      label.lang = language;
      label.textContent = LABELS[file][l];
      link.append(label);
    });
    return link;
  });
  document.getElementById('buttons').replaceChildren(...links);
});
