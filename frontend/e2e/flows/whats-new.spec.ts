import { expect, test } from '@playwright/test';

import { WHATS_NEW, WHATS_NEW_DAYS } from '../../src/data/whats-new';
import { api } from './helpers/setup';
import { ADMIN_URL, loginAdmin } from './helpers/ui';

/** "What's new": every account sees the note of an update once, and closing it is kept on the account. */
test("What's new shows once and stays closed after a reload", async ({ page, request }) => {
  test.skip(
    !WHATS_NEW || Date.now() - Date.parse(`${WHATS_NEW.date}T00:00:00Z`) > WHATS_NEW_DAYS * 86_400_000,
    'no recent note',
  );
  await loginAdmin(page);
  await api(request, 'POST', '/auth/whats-new-seen', { id: 'an-older-note' });
  const dialog = page.getByRole('dialog', { name: "What's new" });

  await page.goto(`${ADMIN_URL}/orders/oms`);
  await expect(dialog).toContainText(WHATS_NEW!.title.en);
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/auth/whats-new-seen') && r.status() === 204);
  await dialog.getByRole('button', { name: 'Got it' }).click();
  await saved;
  await expect(dialog).toHaveCount(0);

  const profile = page.waitForResponse((r) => r.url().endsWith('/api/auth/me') && r.ok());
  await page.reload();
  expect((await (await profile).json()).data.whatsNewSeen).toBe(WHATS_NEW!.id);
  await expect(page.locator('#admin-root')).toBeVisible();
  await expect(dialog).toHaveCount(0);
});
