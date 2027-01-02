import { expect, test } from './fake-tv';

const MAGNET = 'magnet:?xt=urn:btih:abc';

test('warns before the first torrent, until told not to', async ({
  app,
  page,
}) => {
  const dialog = page.getByRole('dialog');
  const link = page.getByRole('textbox', { name: 'Link magnet' });
  await app.button('Link magnet o torrent…').click();
  await expect(dialog).toContainText('Usa solo file legali e sicuri');
  await expect(dialog).toContainText('vede il tuo indirizzo IP');
  await app.button('Annulla').click();
  await expect(dialog).toHaveCount(0);
  // Also for a file dropped on the window: nothing is asked to the network before.
  await app.drop(['/x/btih.torrent']);
  await expect(dialog).toContainText('Usa solo file legali e sicuri');
  expect(await app.calls()).toEqual([]);
  await app.button('Continua').click();
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await app.button('Chiudi').click();
  await app.button('Link magnet o torrent…').click();
  await page.getByLabel('Non chiedermelo più').check();
  await app.button('Continua').click();
  await expect(link).toBeVisible();
  await page.reload();
  await app.button('Scegli i file').click();
  await expect(app.options('Aggiungi')).toHaveText(['File', 'Torrent/Magnet']);
  // The same choice twice: nothing stays selected.
  await app.set({ files: ['/x/b.mkv'] });
  await app.menu('Aggiungi').selectOption('files');
  await expect(app.button('b.mkv')).toBeVisible();
  await app.set({ files: ['/x/d.mp4'] });
  await app.menu('Aggiungi').selectOption('files');
  await expect(app.button('d.mp4')).toBeVisible();
  await app.menu('Aggiungi').selectOption('torrent');
  await expect(link).toBeVisible();
  await expect(dialog).not.toContainText('Usa solo file legali e sicuri');
});

test.describe('after the warning', () => {
  test.beforeEach(async ({ app, page }) => {
    await page.evaluate(() => localStorage.setItem('torrentWarning', 'yes'));
    await page.reload();
    await app.button('Link magnet o torrent…').click();
  });

  test('casts a file while it downloads, then forgets it', async ({
    app,
    page,
  }) => {
    const dialog = page.getByRole('dialog');
    await page.getByRole('textbox', { name: 'Link magnet' }).fill(MAGNET);
    await app.button('Cerca i file').click();
    // Only what Crust can play.
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await dialog.getByText('uno.mp4').click();
    await expect(dialog).toHaveCount(0);
    const spinner = page.getByRole('status', { name: 'Scarico l’inizio' });
    await expect(spinner).toBeVisible();
    await expect(page.getByText('Stai ricevendo da: 3 utenti')).toBeVisible();
    await expect(app.current).toHaveText('uno.mp4');
    await expect(spinner).toHaveCount(0);
    await expect(page.getByText('2,1 MB/s')).toBeVisible();
    // A picture and the starting point, from the part that is already here.
    await expect(page.locator('.screen img')).toBeVisible();
    await expect(page.getByText('00:00 / 10:00')).toBeVisible();
    await expect(page.getByText('Stai ricevendo da: 12 utenti')).toBeVisible();
    // Only while casting.
    const whole = page.getByLabel('Scarica subito tutto il file');
    await expect(whole).toHaveCount(0);
    await expect(app.options('Audio')).toHaveText(['a file completo']);
    await app.cast();
    expect(await app.calls()).toContain(
      'cast_load chromecast subtitle=null start=0',
    );
    const slider = page.locator('.slider', {
      has: page.getByLabel('Posizione'),
    });
    await expect(slider).toHaveAttribute(
      'style',
      /var\(--ready\) 60%, var\(--ready\) 70%/,
    );
    // Frames only where the video has been downloaded.
    const bar = page.getByLabel('Posizione');
    const width = (await bar.boundingBox())!.width;
    const image = page.locator('.bubble img');
    await bar.hover({ position: { x: width * 0.2, y: 12 } });
    await expect(image).toBeVisible();
    await bar.hover({ position: { x: width * 0.45, y: 12 } });
    await expect(page.locator('.bubble')).toBeVisible();
    await expect(image).toHaveCount(0);
    await bar.hover({ position: { x: width * 0.65, y: 12 } });
    await expect(image).toBeVisible();
    await expect(whole).not.toBeChecked();
    await whole.check();
    expect(await app.calls()).toEqual([
      'set_whole_torrent torrent:abc/1/uno.mp4 whole=true',
    ]);
    // Complete: what is inside is read again, without disturbing the TV.
    await app.set({
      download: { done: 1, speed: 0, senders: 0, whole: true, parts: [[0, 1]] },
    });
    await expect(slider).not.toHaveAttribute('style', /--ready/);
    await expect(whole).toHaveCount(0);
    expect(await app.calls()).toEqual(['share_file torrent:abc/1/uno.mp4']);
    await app.button('Interrompi').click();
    await expect(page.getByText('01:05 / 10:00')).toBeVisible();
    await (await app.rowAction('Togli uno.mp4 dalla coda', 'uno.mp4')).click();
    await expect(app.button('Scegli i file')).toBeVisible();
    expect(await app.calls()).toContain('close_torrents');
    await expect(page.getByText('uno.mp4')).toHaveCount(0);
  });

  test('offers what is inside as soon as the file is complete', async ({
    app,
    page,
  }) => {
    await page.getByRole('textbox', { name: 'Link magnet' }).fill(MAGNET);
    await app.button('Cerca i file').click();
    await page.getByText('due.mkv').click();
    await app.cast();
    await expect(app.options('Audio')).toHaveText(['a file completo']);
    await expect(app.options('Sottotitoli')).toHaveText(['a file completo']);
    await app.set({
      download: { done: 1, speed: 0, senders: 0, whole: true, parts: [[0, 1]] },
    });
    await expect(app.menu('Audio')).toBeEnabled();
    await expect(app.button('Pausa')).toBeEnabled();
    await app.calls();
    // The TV does not know these subtitles yet: the file is sent again, once.
    await app.menu('Sottotitoli').selectOption('0');
    await expect(app.menu('Sottotitoli')).toHaveValue('0');
    await expect(app.menu('Sottotitoli')).toBeEnabled();
    expect(await app.calls()).toEqual([
      'cast_load chromecast subtitle=0 start=65',
    ]);
    await app.menu('Sottotitoli').selectOption('');
    await expect(app.menu('Sottotitoli')).toHaveValue('');
    expect(await app.calls()).toEqual([
      'cast_control chromecast {"subtitle":null}',
    ]);
  });

  test('reads what is inside even if it completes while the TV starts', async ({
    app,
    page,
  }) => {
    await page.getByRole('textbox', { name: 'Link magnet' }).fill(MAGNET);
    await app.button('Cerca i file').click();
    await page.getByText('due.mkv').click();
    await expect(app.button('Trasmetti')).toBeEnabled();
    await app.button('Trasmetti').click();
    await app.set({
      download: { done: 1, speed: 0, senders: 0, whole: true, parts: [[0, 1]] },
    });
    await expect(app.menu('Audio')).toBeEnabled();
  });

  test('explains a link that does not work', async ({ app, page }) => {
    await expect(app.button('Cerca i file')).toBeDisabled();
    await page.getByRole('textbox', { name: 'Link magnet' }).fill('magnet:?x');
    await app.button('Cerca i file').click();
    await expect(app.error).toHaveText('Link non valido');
  });
});
