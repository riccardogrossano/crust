import { expect, test } from './fake-tv';

test('changes language at once, without stopping', async ({ app, page }) => {
  await app.open();
  await app.cast();
  await app.calls();
  await app.button('Impostazioni').click();
  await expect(page.getByText('Lingua', { exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(app.menu('Lingua')).toHaveValue('auto');
  await expect(app.options('Lingua')).toHaveText([
    'Automatica (del computer)',
    'Italiano',
    'English',
    'Español',
    'Français',
    'Deutsch',
  ]);
  await app.menu('Lingua').selectOption('English');
  await expect(app.menu('Language')).toHaveValue('en');
  await app.button('Close').click();
  await expect(app.button('Pause')).toBeEnabled();
  await expect(app.options('Subtitles')).toHaveText([
    'None',
    'English',
    'Italian',
  ]);
  await expect(app.current).toHaveText('a.mp4');
  expect(await app.calls()).toEqual([]);
  await app.button('Settings').click();
  await app.menu('Language').selectOption('auto');
  await expect(app.button('Chiudi')).toBeVisible();
});

test('looks for updates from the settings', async ({ app, page }) => {
  await app.menuItem('settings');
  await app.button('Cerca aggiornamenti').click();
  await expect(page.getByRole('dialog')).toContainText(
    'Hai già la versione più recente.',
  );
});

test('follows the computer, or the chosen appearance', async ({
  app,
  page,
}) => {
  const html = page.locator('html');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await app.button('Impostazioni').click();
  await app.menu('Aspetto').selectOption('Chiaro');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await app.button('Impostazioni').click();
  await expect(app.menu('Aspetto')).toHaveValue('light');
  await app.menu('Aspetto').selectOption('auto');
  await expect(html).toHaveAttribute('data-theme', 'dark');
});
