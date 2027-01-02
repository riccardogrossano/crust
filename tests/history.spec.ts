import { expect, test, type App } from './fake-tv';

const history = (app: App) => app.page.locator('.history .open span');

test('lists the files opened before, the last one first', async ({
  app,
  page,
}) => {
  await expect(page.getByText('Recenti')).toHaveCount(0);
  await app.open('/x/a.mp4', '/x/b.mkv', '/x/c.jpg');
  await app.button('b.mkv').click();
  await expect(app.current).toHaveText('b.mkv');
  await app.button('a.mp4').click();
  await expect(app.current).toHaveText('a.mp4');
  await page.reload();
  // The third one was in the queue but never opened.
  await expect(history(app)).toHaveText(['a.mp4', 'b.mkv']);
  await app.button('b.mkv').click();
  await expect(app.current).toHaveText('b.mkv');
  await expect(app.rows).toHaveText(['b.mkv']);
  // Still there, without what is in the queue: a click adds to it.
  await expect(history(app)).toHaveText(['a.mp4']);
  await app.button('a.mp4').click();
  await expect(app.rows).toHaveText(['b.mkv', 'a.mp4']);
  await expect(history(app)).toHaveCount(0);
  await expect(app.current).toHaveText('b.mkv');
});

test('forgets the files that no longer exist', async ({ app, page }) => {
  await page.evaluate(() =>
    localStorage.setItem('history', '["/x/a.mp4","/x/gone.mkv"]'),
  );
  await page.addInitScript(() => (window.tv.missing = ['/x/gone.mkv']));
  await page.reload();
  await expect(history(app)).toHaveText(['a.mp4']);
  expect(await page.evaluate(() => localStorage.getItem('history'))).toBe(
    '[{"path":"/x/a.mp4","time":0}]',
  );
});

test('can be cleared, and survives damaged data', async ({ app, page }) => {
  await app.open('/x/a.mp4');
  await page.reload();
  await app.button('Svuota').click();
  await expect(history(app)).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem('history', '{oops'));
  await page.reload();
  await expect(app.button('Scegli i file')).toBeVisible();
  await expect(app.error).toHaveCount(0);
});

test('resumes a video where it was left, even if the app closes', async ({
  app,
  page,
}) => {
  await app.open('/x/b.mkv');
  await app.cast();
  await app.setStatus({ time: 240 });
  await expect(page.getByText('04:00 / 10:00')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Riprendi da 04:00')).toBeVisible();
  await page.getByText('Riprendi da 04:00').click();
  await expect(page.getByText('04:00 / 10:00')).toBeVisible();
  await app.calls();
  await app.cast();
  expect(await app.calls()).toEqual([
    'cast_load chromecast subtitle=null start=240',
  ]);
});

test('starts over what was finished, and songs', async ({ app, page }) => {
  await app.open('/x/b.mkv', '/x/d.mp3');
  await app.cast();
  await app.setStatus({ time: 599 });
  await expect(page.getByText('09:59 / 10:00')).toBeVisible();
  await app.setStatus({ finished: true });
  await expect(app.current).toHaveText('d.mp3');
  await expect(app.button('Pausa')).toBeEnabled();
  await page.waitForTimeout(1200);
  await page.reload();
  await expect(history(app)).toHaveText(['d.mp3', 'b.mkv']);
  await expect(page.getByText('Riprendi da')).toHaveCount(0);
});
