import { expect, test } from './fake-tv';

test.use({ locale: 'en-US' });

test('speaks English where the computer is not in Italian', async ({
  app,
  page,
}) => {
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await app.button('Choose files').click();
  await app.button('Cast').click();
  await expect(page.getByText('Playing on TV via Chromecast')).toBeVisible();
  await expect(app.button('Forward 10 seconds')).toBeEnabled();
  await expect(await app.rowAction('Move down a.mp4', 'a.mp4')).toBeVisible();
  const option = (menu: string) =>
    page.getByRole('combobox', { name: menu, exact: true }).locator('option');
  await expect(option('Subtitles')).toHaveText(['None', 'English', 'Italian']);
  await expect(option('Speed').first()).toHaveText('0.5×');
});
