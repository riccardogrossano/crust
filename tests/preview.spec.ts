import { expect, test } from './fake-tv';

const bubble = '.bubble';

test('shows the frame under the pointer above the bar', async ({
  app,
  page,
}) => {
  await app.open('/x/b.mkv');
  const slider = page.getByRole('slider', { name: 'Posizione' });
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator(bubble)).toContainText('05:00');
  await expect(page.locator(`${bubble} img`)).toBeVisible();
  expect(await page.evaluate(() => window.tv.frames)).toContain(300);
  const shown = (await page.locator(bubble).boundingBox())!;
  expect(shown.x + shown.width / 2).toBeCloseTo(box.x + box.width / 2, -1);
  expect(shown.y + shown.height).toBeLessThan(box.y + box.height / 2);
  await page.mouse.move(0, 0);
  await expect(page.locator(bubble)).toHaveCount(0);
});

test('does not ask for every frame the pointer crosses', async ({
  app,
  page,
}) => {
  await app.open('/x/b.mkv');
  await page.waitForTimeout(300);
  await page.evaluate(() => (window.tv.frames = []));
  const slider = page.getByRole('slider', { name: 'Posizione' });
  const box = (await slider.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 10, y);
  await page.mouse.move(box.x + box.width - 10, y, { steps: 60 });
  await expect(page.locator(`${bubble} img`)).toBeVisible();
  const frames = await page.evaluate(() => window.tv.frames.length);
  expect(frames).toBeLessThan(15);
});

test('starts from the chosen point, and resumes from there', async ({
  app,
  page,
}) => {
  await app.open('/x/b.mkv');
  await page.getByRole('slider', { name: 'Posizione' }).fill('120');
  await expect(page.getByText('02:00 / 10:00')).toBeVisible();
  await app.cast();
  await app.setStatus({ time: 240 });
  await expect(page.getByText('04:00 / 10:00')).toBeVisible();
  await app.button('Interrompi').click();
  await expect(app.button('Trasmetti')).toBeEnabled();
  await expect(page.getByText('04:00 / 10:00')).toBeVisible();
  await app.cast();
  expect(await app.calls()).toEqual([
    'cast_load chromecast subtitle=null start=120',
    'cast_control chromecast "stop"',
    'cast_load chromecast subtitle=null start=240',
  ]);
});

test('has no bar for photos', async ({ app, page }) => {
  await app.open('/x/c.jpg');
  await expect(page.getByRole('slider')).toHaveCount(0);
});

test('fits the smallest window', async ({ app, page }) => {
  await page.setViewportSize({ width: 600, height: 660 });
  await app.open();
  await app.cast();
  const hidden = await page.evaluate(() => {
    const { scrollHeight, scrollWidth } = document.documentElement;
    return [scrollHeight - innerHeight, scrollWidth - innerWidth];
  });
  expect(hidden).toEqual([0, 0]);
});
