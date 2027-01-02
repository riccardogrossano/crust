import { expect, test } from './fake-tv';

const MAGNET = 'magnet:?xt=urn:btih:abc';

test('opens torrents only after the user turns them on', async ({
  app,
  page,
}) => {
  await expect(app.button('Apri un torrent')).toHaveCount(0);
  await app.drop(['/x/film.torrent']);
  await expect(app.error).toContainText('attivali nelle impostazioni');
  await app.button('Impostazioni').click();
  const choice = page.getByLabel('Apri torrent e link magnet');
  await expect(choice).not.toBeChecked();
  await expect(page.getByText('Usa solo file legali e sicuri')).toBeVisible();
  await expect(page.getByText('vede il tuo indirizzo IP')).toBeVisible();
  await choice.check();
  await page.reload();
  await expect(app.button('Apri un torrent')).toBeVisible();
});

test.describe('with torrents on', () => {
  test.beforeEach(async ({ app, page }) => {
    await page.evaluate(() => localStorage.setItem('torrents', 'on'));
    await page.reload();
    await app.button('Apri un torrent').click();
    await expect(
      page.getByRole('dialog').getByText('Usa solo file legali e sicuri'),
    ).toBeVisible();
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
    await expect(app.current).toHaveText('uno.mp4');
    const progress = page.getByLabel('Scaricamento');
    await expect(progress).toBeVisible();
    await expect(page.getByText('2,1 MB/s · utenti: 12')).toBeVisible();
    await app.cast();
    expect(await app.calls()).toContain(
      'cast_load chromecast subtitle=null start=0',
    );
    // Complete while casting: the file is opened again only after that.
    await app.set({ download: { done: 1, speed: 0, peers: 0 } });
    await expect(progress).toHaveCount(0);
    expect(await app.calls()).toEqual([]);
    await app.button('Interrompi').click();
    await expect(page.getByText('01:05 / 10:00')).toBeVisible();
    await (await app.rowAction('Togli uno.mp4 dalla coda', 'uno.mp4')).click();
    await expect(app.button('Scegli i file')).toBeVisible();
    expect(await app.calls()).toContain('close_torrents');
    await expect(page.getByText('uno.mp4')).toHaveCount(0);
  });

  test('explains a link that does not work', async ({ app, page }) => {
    await expect(app.button('Cerca i file')).toBeDisabled();
    await page.getByRole('textbox', { name: 'Link magnet' }).fill('magnet:?x');
    await app.button('Cerca i file').click();
    await expect(app.error).toHaveText('Link non valido');
  });
});
