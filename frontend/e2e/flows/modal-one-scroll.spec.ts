import { test, expect, type Page } from '@playwright/test';

import { loginAdmin } from './helpers/ui';

/**
 * A window has one scroll bar: the shared Modal body, a direct child of the dialog. Content with its own
 * scroll gives a second bar on tall screens, and takes over the scrolling on short ones. The screen is
 * kept short so each form is longer than its window. Nothing is saved.
 */
async function expectOnlyTheWindowScrolls(page: Page) {
  const dialog = page.getByRole('dialog');
  const scrollAreas = () =>
    dialog.evaluate((root) =>
      [...root.querySelectorAll('*')]
        .filter(
          (el) =>
            el.tagName !== 'TEXTAREA' &&
            ['auto', 'scroll'].includes(getComputedStyle(el).overflowY) &&
            el.scrollHeight > el.clientHeight,
        )
        .map((el) => (el.parentElement === root ? 'window' : 'content')),
    );
  await expect.poll(scrollAreas).toEqual(['window']);
}

for (const { name, path, button, height } of [
  { name: 'New product', path: '/products', button: 'New product', height: 600 },
  { name: 'New user', path: '/users', button: 'New user', height: 500 },
  { name: 'New adjustment', path: '/inventory/adjustments', button: 'New adjustment', height: 280 },
]) {
  test(`the ${name} window has one scroll bar`, async ({ page }) => {
    await loginAdmin(page);
    await page.goto(path);
    await page.getByRole('button', { name: button }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.setViewportSize({ width: 1400, height });
    await expectOnlyTheWindowScrolls(page);
  });
}
