import { expect, test } from './fake-tv';

const TARGET = 'Trasmetti su';

test('prefers Chromecast', async ({ app }) => {
  await app.open('/x/b.mkv');
  await expect(app.options(TARGET)).toContainText(['TV (auto: Chromecast)']);
  await app.cast();
  expect(await app.calls()).toEqual([
    'cast_load chromecast subtitle=null start=0',
  ]);
  await expect(app.menu(TARGET)).toBeDisabled();
});

test('uses and remembers the chosen device', async ({ app, page }) => {
  await app.open();
  await app.menu(TARGET).selectOption('dlna');
  // Chromecast only: still there, with the reason.
  await expect(app.menu('Sottotitoli')).toBeDisabled();
  await expect(app.options('Sottotitoli')).toHaveText(['non con DLNA']);
  await app.setStatus({ speed: null });
  await app.cast();
  expect(await app.calls()).toEqual(['cast_load dlna subtitle=null start=0']);
  await expect(page.getByText('In riproduzione su TV via DLNA')).toBeVisible();
  await expect(app.menu('Velocità')).toBeDisabled();
  await expect(app.options('Velocità')).toHaveText(['non con DLNA']);
  await expect(app.options('Sottotitoli')).toHaveText(['non con DLNA']);
  await page.reload();
  await expect(app.menu(TARGET)).toHaveValue('dlna');
});

test('waits for the chosen device instead of using another', async ({
  app,
  page,
}) => {
  const tv = { id: 'cast', name: 'TV', kind: 'chromecast' } as const;
  const bedroom = { ...tv, id: 'bedroom', name: 'Camera' };
  await app.set({ devices: [tv, bedroom] });
  await app.open('/x/a.mp4');
  await app.menu(TARGET).selectOption('bedroom');
  await app.set({ devices: [tv] });
  const missing = page.getByRole('option', { name: 'Camera: non disponibile' });
  await expect(missing).toBeAttached();
  await expect(app.menu(TARGET)).toHaveValue('bedroom');
  await app.findAirPlay();
  await expect(app.button('Trasmetti')).toBeDisabled();
  await app.set({ devices: [tv, bedroom] });
  await expect(app.button('Trasmetti')).toBeEnabled();
  await expect(missing).toHaveCount(0);
  await app.set({ devices: [tv] });
  await expect(app.button('Trasmetti')).toBeDisabled();
  await app.menu(TARGET).selectOption('auto');
  await expect(app.button('Trasmetti')).toBeEnabled();
});

test('picks a speaker by itself only for music', async ({ app }) => {
  await app.set({
    devices: [
      { id: 'nest', name: 'Nest', kind: 'chromecast', speaker: true },
      { id: 'dlna', name: 'TV', kind: 'dlna' },
    ],
  });
  await app.open('/x/b.mkv', '/x/c.jpg', '/x/d.mp3');
  const automatic = app.options(TARGET).first();
  await expect(automatic).toHaveText('TV (auto: DLNA)');
  await app.button('c.jpg').click();
  await expect(app.current).toHaveText('c.jpg');
  await expect(automatic).toHaveText('TV (auto: DLNA)');
  await app.button('d.mp3').click();
  await expect(automatic).toHaveText('Nest (auto: Chromecast)');
});

test('goes on when a DLNA TV just stops at the end', async ({ app, page }) => {
  await app.open('/x/a.mp4', '/x/b.mkv');
  await app.menu(TARGET).selectOption('dlna');
  await app.cast();
  await app.setStatus({ time: 598.5 });
  await page.waitForTimeout(1300);
  await app.setStatus(null);
  await expect(app.current).toHaveText('b.mkv');
});

test('controls AirPlay from the same remote', async ({ app, page }) => {
  await app.open('/x/a.mp4');
  await app.findAirPlay();
  await app.menu(TARGET).selectOption('airplay');
  await app.button('Trasmetti').click();
  // Nothing starts until a TV is picked in the menu of macOS.
  await expect(app.button('Trasmetti')).toBeVisible();
  expect(await app.calls()).toEqual(['picker']);
  // The sample lasts 3 seconds: on a busy computer it could end too soon.
  await page
    .locator('video')
    .evaluate(v => void ((v as HTMLVideoElement).loop = true));
  await app.connectAirPlay(true);
  await expect(page.getByText('su AirPlay via AirPlay')).toHaveCount(0);
  await expect(page.getByText('In riproduzione su AirPlay')).toBeVisible();
  await app.button('Pausa').click();
  await expect(app.button('Riproduci')).toBeEnabled();
  const paused = () =>
    page.locator('video').evaluate(v => (v as HTMLVideoElement).paused);
  expect(await paused()).toBe(true);
  await app.button('Riproduci').click();
  await expect(app.button('Pausa')).toBeEnabled();
  await app.connectAirPlay(false);
  await expect(app.button('Trasmetti')).toBeVisible();
  // It must not go on, heard but not seen, on the Mac.
  expect(await paused()).toBe(true);
  expect(await app.calls()).toEqual([]);
});

test('turns AirPlay off for MKV files and photos', async ({ app }) => {
  const airPlay = app.options(TARGET).nth(2);
  await app.open('/x/b.mkv', '/x/c.jpg');
  await app.findAirPlay();
  await expect(airPlay).toBeDisabled();
  await expect(airPlay).toHaveText('AirPlay: formato non supportato (MKV)');
  await app.button('c.jpg').click();
  await expect(airPlay).toHaveText('AirPlay: formato non supportato (JPG)');
});

test('lists every tool, turning off the missing ones', async ({ app }) => {
  await app.set({ devices: [] });
  await expect(app.options(TARGET)).toHaveText([
    'Ricerca delle TV…',
    'Chromecast: nessuna TV trovata',
    'AirPlay: prima apri un file',
    'DLNA: nessuna TV trovata',
  ]);
  await expect(app.options(TARGET).nth(1)).toBeDisabled();
  await expect(app.menu(TARGET)).toBeEnabled();
});

test('leaves AirPlay for an MKV, even if chosen', async ({ app }) => {
  await app.open('/x/a.mp4', '/x/b.mkv');
  await app.findAirPlay();
  await app.menu(TARGET).selectOption('airplay');
  await app.button('b.mkv').click();
  await expect(app.current).toHaveText('b.mkv');
  await expect(app.menu(TARGET)).toHaveValue('auto');
});

test('without Chromecast prefers AirPlay, then DLNA', async ({ app }) => {
  await app.set({ devices: [{ id: 'dlna', name: 'TV', kind: 'dlna' }] });
  await app.open('/x/a.mp4', '/x/b.mkv');
  const automatic = app.options(TARGET).first();
  await expect(automatic).toHaveText('TV (auto: DLNA)');
  await app.findAirPlay();
  await expect(automatic).toHaveText('AirPlay (auto)');
  // AirPlay cannot take this one.
  await app.button('b.mkv').click();
  await expect(automatic).toHaveText('TV (auto: DLNA)');
  await app.cast();
  expect(await app.calls()).toContain('cast_load dlna subtitle=null start=0');
});
