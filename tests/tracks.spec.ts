import { expect, test } from './fake-tv';

const progress = 'progress';

test('sends the chosen subtitles, also for the next file', async ({ app }) => {
  await app.open('/x/a.mp4', '/x/b.mkv');
  await expect(app.options('Sottotitoli')).toHaveText([
    'Nessuno',
    'Inglese',
    'Italiano',
    'Scegli un file…',
  ]);
  await app.menu('Sottotitoli').selectOption({ label: 'Italiano' });
  await app.cast();
  await app.menu('Sottotitoli').selectOption({ label: 'Nessuno' });
  await expect(app.menu('Sottotitoli')).toBeEnabled();
  await app.menu('Sottotitoli').selectOption({ label: 'Italiano' });
  await expect(app.menu('Sottotitoli')).toBeEnabled();
  await app.button('Successivo').click();
  await expect(app.current).toHaveText('b.mkv');
  await expect(app.menu('Sottotitoli')).toHaveValue('0');
  expect(await app.calls()).toEqual([
    'cast_load chromecast subtitle=1 start=0',
    'cast_control chromecast {"subtitle":null}',
    'cast_control chromecast {"subtitle":1}',
    'share_file /x/b.mkv',
    'cast_load chromecast subtitle=0 start=0',
  ]);
});

test('adds subtitles from a file', async ({ app }) => {
  await app.open();
  await app.menu('Sottotitoli').selectOption({ label: 'Scegli un file…' });
  await expect(app.menu('Sottotitoli').locator('option:checked')).toHaveText(
    'altro.srt',
  );
});

test('prepares a copy when the TV ignores the speed', async ({ app, page }) => {
  await app.open('/x/b.mkv');
  await app.set({ speedWorks: false });
  await app.cast();
  await app.calls();
  await app.menu('Velocità').selectOption('1.5');
  await app.button('Prepara').click();
  await expect(page.locator(progress)).toBeVisible();
  await expect(app.button('Pausa')).toBeEnabled();
  await expect(app.menu('Velocità')).toHaveValue('1.5');
  expect(await app.calls()).toEqual([
    'cast_control chromecast {"speed":1.5}',
    'prepare_audio track=0 stereo=true',
    'cast_load chromecast subtitle=null start=65',
    'cast_control chromecast {"speed":1.5}',
  ]);
});

test('cancels the preparation and keeps casting', async ({ app, page }) => {
  await app.open('/x/b.mkv');
  await app.set({ speedWorks: false });
  await app.cast();
  await app.menu('Velocità').selectOption('1.5');
  await app.button('Prepara').click();
  await app.button('Annulla').click();
  await expect(page.locator(progress)).toHaveCount(0);
  await expect(app.button('Interrompi')).toBeVisible();
});

test('changes the audio language from the same point', async ({ app }) => {
  await app.open('/x/b.mkv');
  await app.cast();
  await app.calls();
  await app.menu('Audio').selectOption({ label: 'Inglese · AC3 5.1' });
  await expect(app.menu('Audio')).toBeEnabled();
  await expect(app.menu('Audio')).toHaveValue('1');
  expect(await app.calls()).toEqual([
    'prepare_audio track=1 stereo=false',
    'cast_load chromecast subtitle=null start=65',
  ]);
});

test('changes speed in the language in use', async ({ app }) => {
  await app.open('/x/b.mkv');
  await app.set({ speedWorks: false });
  await app.cast();
  await app.menu('Audio').selectOption('1');
  await expect(app.menu('Audio')).toHaveValue('1');
  await expect(app.menu('Velocità')).toBeEnabled();
  await app.calls();
  await app.menu('Velocità').selectOption('1.5');
  await app.button('Prepara').click();
  await expect(app.menu('Velocità')).toHaveValue('1.5');
  await expect(app.menu('Audio')).toHaveValue('1');
  expect(await app.calls()).toContain('prepare_audio track=1 stereo=true');
});
