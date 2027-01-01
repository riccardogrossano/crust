import { expect, test } from './fake-tv';

test.beforeEach(async ({ app: _, page }) => {
  // After the fake TV is installed, before the page looks for updates.
  await page.addInitScript(() => void (window.tv.update = '9.0.0'));
  await page.reload();
});

test('updates only while nothing is playing', async ({ app, page }) => {
  await expect(page.getByText('È disponibile Crust 9.0.0.')).toBeVisible();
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
  await expect(page.getByText('È disponibile')).toBeHidden();
});
