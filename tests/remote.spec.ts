import { expect, test } from './fake-tv';

test.beforeEach(async ({ app }) => {
  await app.open();
});

test('sends a slider value only on release', async ({ app, page }) => {
  await app.cast();
  await app.calls();
  const box = (await page
    .getByRole('slider', { name: 'Volume' })
    .boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.3, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, y, { steps: 4 });
  expect(await app.calls()).toEqual([]);
  await page.mouse.up();
  // One pixel is about 1%.
  await expect(page.getByText(/^(4[89]|5[012])%$/)).toBeVisible();
  const calls = await app.calls();
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatch(/^cast_control chromecast \{"volume":0\.(4[89]|5)/);
});

test('pauses, mutes and skips', async ({ app }) => {
  await app.cast();
  await app.calls();
  await app.button('Avanti di 10 secondi').click();
  await app.button('Muto').click();
  await expect(app.button('Riattiva audio')).toBeEnabled();
  await app.button('Pausa').click();
  await expect(app.button('Riproduci')).toBeEnabled();
  expect(await app.calls()).toEqual([
    'cast_control chromecast {"seek":75}',
    'cast_control chromecast {"mute":true}',
    'cast_control chromecast "pause"',
  ]);
});

test('pauses and skips from the keyboard', async ({ app, page }) => {
  await app.cast();
  await app.calls();
  // Not on a control, which would use the keys itself.
  await page.locator('.player .name').click();
  await page.keyboard.press('ArrowRight');
  // A command sent before the last one is over is ignored.
  await expect(page.getByText('01:15 / 10:00')).toBeVisible();
  await expect(app.button('Pausa')).toBeEnabled();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByText('01:05 / 10:00')).toBeVisible();
  await expect(app.button('Pausa')).toBeEnabled();
  await page.keyboard.press('Space');
  await expect(app.button('Riproduci')).toBeEnabled();
  await page.keyboard.press('Meta+ArrowRight');
  await page.getByRole('slider', { name: 'Volume' }).focus();
  await page.keyboard.press('Space');
  await expect(app.button('Pausa')).toBeEnabled();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('31%')).toBeVisible();
  await app.button('Muto').focus();
  await page.keyboard.press('Space');
  await expect(app.button('Riattiva audio')).toBeEnabled();
  expect(await app.calls()).toEqual([
    'cast_control chromecast {"seek":75}',
    'cast_control chromecast {"seek":65}',
    'cast_control chromecast "pause"',
    'cast_control chromecast "play"',
    'cast_control chromecast {"volume":0.31}',
    'cast_control chromecast {"mute":true}',
  ]);
});

test('survives two network errors, not three', async ({ app, page }) => {
  await app.cast();
  await app.set({ failures: 2 });
  await page.waitForTimeout(3500);
  await expect(app.button('Interrompi')).toBeVisible();
  await app.set({ failures: 3 });
  await expect(app.error).toContainText('Rete non disponibile');
  await expect(app.button('Trasmetti')).toBeVisible();
});

test('reports a file the TV drops, and does not skip it', async ({ app }) => {
  await app.setStatus({ time: 0, finished: true });
  // The fake TV clears `finished` on load, as a real one starts with a new media.
  await app.button('Trasmetti').click();
  await expect(app.button('Interrompi')).toBeVisible();
  await app.setStatus({ time: 0, finished: true });
  await expect(app.error).toContainText('non riesce a riprodurre');
  await expect(app.current).toHaveText('a.mp4');
});

test('stops from the button', async ({ app }) => {
  await app.cast();
  await app.calls();
  await app.button('Interrompi').click();
  await expect(app.button('Trasmetti')).toBeVisible();
  expect(await app.calls()).toEqual(['cast_control chromecast "stop"']);
});

test('keeps the computer awake until the end', async ({ app, page }) => {
  const awake = () => page.evaluate(() => window.tv.awake);
  await expect.poll(awake).toBe(false);
  await app.cast();
  await expect.poll(awake).toBe(true);
  // Also when nobody pressed stop.
  await app.setStatus(null);
  await expect.poll(awake).toBe(false);
});

test('follows the TV after a slider goes back where it was', async ({
  app,
  page,
}) => {
  await app.cast();
  const slider = page.getByRole('slider', { name: 'Volume' });
  const volume = page.locator('.volume .slider > span');
  const box = (await slider.boundingBox())!;
  const y = box.y + box.height / 2;
  const start = box.x + 8 + (box.width - 16) * 0.3;
  await page.mouse.move(start, y);
  await page.mouse.down();
  await page.mouse.move(start + 60, y, { steps: 4 });
  await expect(volume).not.toHaveText('30%');
  await page.mouse.move(start, y, { steps: 4 });
  await expect(volume).toHaveText('30%');
  // Away from the bar, as it often happens.
  await page.mouse.move(start, y + 60);
  await page.mouse.up();
  // Someone uses the remote of the TV.
  await app.setStatus({ volume: 0.06 });
  await expect(volume).toHaveText('6%');
});
