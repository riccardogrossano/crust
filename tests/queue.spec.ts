import { expect, test } from './fake-tv';

test('shows the chosen files and opens the first', async ({ app }) => {
  await app.open();
  await expect(app.rows).toHaveText(['a.mp4', 'b.mkv', 'c.jpg']);
  await expect(app.current).toHaveText('a.mp4');
});

test('adds dropped files while casting, without touching the TV', async ({
  app,
}) => {
  await app.open();
  await app.cast();
  await app.calls();
  await app.drop(['/x/d.mp3', '/x/a.mp4', '/x/no.txt']);
  await expect(app.rows).toHaveText(['a.mp4', 'b.mkv', 'c.jpg', 'd.mp3']);
  expect(await app.calls()).toEqual([]);
});

test('refuses files it does not support', async ({ app }) => {
  await app.drop(['/x/no.txt']);
  await expect(app.error).toContainText('formato non supportato (TXT)');
});

test('moves and removes files', async ({ app }) => {
  await app.open();
  await (await app.rowAction('Sposta su c.jpg', 'c.jpg')).click();
  await expect(app.rows).toHaveText(['a.mp4', 'c.jpg', 'b.mkv']);
  await (await app.rowAction('Togli a.mp4 dalla coda', 'a.mp4')).click();
  await expect(app.rows).toHaveText(['c.jpg', 'b.mkv']);
  await expect(app.current).toHaveText('c.jpg');
});

test('keeps the file on air in the queue', async ({ app }) => {
  await app.open();
  await app.cast();
  await expect(
    await app.rowAction('Togli a.mp4 dalla coda', 'a.mp4'),
  ).toBeDisabled();
});

test('goes on to the next file when one ends', async ({ app }) => {
  await app.open('/x/a.mp4', '/x/b.mkv');
  await app.cast();
  await app.setStatus({ finished: true });
  await expect(app.current).toHaveText('b.mkv');
  await expect(app.button('Interrompi')).toBeVisible();
});

test('stops when the TV is used for something else', async ({ app }) => {
  await app.open();
  await app.cast();
  await app.calls();
  await app.setStatus(null);
  await expect(app.button('Trasmetti')).toBeVisible();
  expect(await app.calls()).toEqual([]);
});

test('plays a file clicked while casting on the same device', async ({
  app,
}) => {
  await app.open();
  await app.cast();
  await app.calls();
  await app.button('b.mkv').click();
  await expect(app.button('Interrompi')).toBeVisible();
  expect(await app.calls()).toEqual([
    'share_file /x/b.mkv',
    'cast_load chromecast subtitle=null start=0',
  ]);
});

test('waits for the user after a photo', async ({ app, page }) => {
  await app.open('/x/c.jpg', '/x/a.mp4');
  await app.button('Trasmetti').click();
  await expect(app.button('Interrompi')).toBeVisible();
  await app.setStatus({ finished: true });
  await page.waitForTimeout(1500);
  await expect(app.current).toHaveText('c.jpg');
});
