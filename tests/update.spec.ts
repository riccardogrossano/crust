import { expect, test } from './fake-tv';

test.beforeEach(async ({ app: _app, page }) => {
  await page.evaluate(() => sessionStorage.setItem('update', '9.0.0'));
  await page.reload();
});

test('updates only while nothing is playing', async ({ app, page }) => {
  await expect(page.locator('.notice')).toContainText(
    'È disponibile Crust 9.0.0.',
  );
  await app.open();
  await app.cast();
  await expect(app.button('Aggiorna e riavvia')).toBeDisabled();
  await app.button('Interrompi').click();
  await expect(app.button('Trasmetti')).toBeEnabled();
  await app.calls();
  await app.button('Aggiorna e riavvia').click();
  await expect(page.getByText('Scarico Crust 9.0.0…')).toBeVisible();
  // The restart would stop it.
  await expect(app.button('Trasmetti')).toBeDisabled();
  expect(await app.calls()).toEqual(['install_update']);
});

test('can try again after a failure, or later', async ({ app, page }) => {
  await app.set({ updateFails: true });
  await app.button('Aggiorna e riavvia').click();
  await expect(app.error).toContainText('Aggiornamento non riuscito');
  await expect(app.button('Aggiorna e riavvia')).toBeEnabled();
  await app.button('Più tardi').click();
  await expect(page.locator('.notice')).toBeHidden();
});

test('looks for updates from the menu', async ({ app, page }) => {
  await app.button('Più tardi').click();
  await app.open();
  await app.cast();
  const dialog = page.getByRole('dialog', { name: 'Impostazioni' });
  await app.set({ update: null });
  await app.menuItem('update');
  await expect(dialog).toContainText('Hai già la versione più recente.');
  await app.set({ offline: true });
  await app.menuItem('update');
  await expect(dialog).toContainText('Controllo non riuscito');
  await app.set({ offline: false, update: '9.1.0' });
  await app.menuItem('update');
  await expect(dialog).toContainText('È disponibile Crust 9.1.0.');
  await expect(app.button('Aggiorna e riavvia')).toBeDisabled();
  // The keys of the remote do not work behind the window.
  await app.calls();
  await page.keyboard.press('ArrowRight');
  expect(await app.calls()).toEqual([]);
  await app.button('Chiudi').click();
  await app.button('Interrompi').click();
  await expect(app.button('Trasmetti')).toBeEnabled();
  await app.menuItem('update');
  await app.button('Aggiorna e riavvia').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Scarico Crust 9.1.0…')).toBeVisible();
});
