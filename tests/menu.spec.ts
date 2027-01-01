import { expect, test } from './fake-tv';

test('commands the TV from the native menu', async ({ app, page }) => {
  const enabled = () => page.evaluate(() => window.tv.playbackMenu);
  await app.menuItem('open');
  await expect(app.button('Trasmetti')).toBeEnabled();
  await expect.poll(enabled).toBe(false);
  await app.cast();
  await expect.poll(enabled).toBe(true);
  await app.calls();
  await app.menuItem('forward');
  // A command sent before the last one is over is ignored.
  await expect(page.getByText('01:15 / 10:00')).toBeVisible();
  await expect(app.button('Pausa')).toBeEnabled();
  await app.menuItem('mute');
  await expect(app.button('Riattiva audio')).toBeEnabled();
  await app.menuItem('play');
  await expect(app.button('Riproduci')).toBeEnabled();
  expect(await app.calls()).toEqual([
    'cast_control chromecast {"seek":75}',
    'cast_control chromecast {"mute":true}',
    'cast_control chromecast "pause"',
  ]);
  await app.menuItem('next');
  await expect(app.current).toHaveText('b.mkv');
  await expect(app.button('Interrompi')).toBeEnabled();
  await app.menuItem('previous');
  await expect(app.current).toHaveText('a.mp4');
  await expect(app.button('Interrompi')).toBeEnabled();
  await app.menuItem('stop');
  await expect(app.button('Trasmetti')).toBeVisible();
  await expect.poll(enabled).toBe(false);
});
