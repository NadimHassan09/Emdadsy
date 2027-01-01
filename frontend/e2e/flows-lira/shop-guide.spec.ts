import { expect, test } from '@playwright/test';

import { CLIENT_EMAIL, CLIENT_URL, DEMO_PASSWORD, SHOP_GUIDE_ID, saveAsRead } from '../flows/helpers/ui';

/** D-190: on a phone, a shop user reads the guide to its end once; it does not come back after a reload or a new sign-in. */
test('The shop guide shows once per account', async ({ browser }) => {
  const auth = `${CLIENT_URL}/api/client/auth`;
  await saveAsRead(auth, CLIENT_EMAIL, DEMO_PASSWORD, 'an-older-guide');
  const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 375, height: 812 } });
  try {
    const page = await ctx.newPage();
    const signIn = async () => {
      await page.goto('/login');
      await page.locator('input[type="email"]').first().fill(CLIENT_EMAIL);
      await page.locator('input[type="password"]').first().fill(DEMO_PASSWORD);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page).toHaveURL(/\/dashboard/);
    };
    await signIn();
    const dialog = page.getByRole('dialog', { name: "What's new in your account" });
    for (const [i, heading] of [/new Syrian pounds/, /API/, /Excel/, /yourself/].entries()) {
      await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(heading);
      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(375);
      if (i < 3) await dialog.getByRole('button', { name: 'Next' }).click();
    }
    const saved = page.waitForResponse((r) => r.url().endsWith('/auth/whats-new-seen') && r.status() === 204);
    await dialog.getByRole('button', { name: 'Got it' }).click();
    await saved;
    await expect(dialog).toHaveCount(0);

    const profile = page.waitForResponse((r) => r.url().endsWith('/api/client/auth/me') && r.ok());
    await page.reload();
    expect((await (await profile).json()).data.whatsNewSeen).toBe(SHOP_GUIDE_ID);
    await expect(page.locator('#client-portal-root')).toBeVisible();
    await expect(dialog).toHaveCount(0);

    await ctx.clearCookies();
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    const loaded = page.waitForResponse((r) => r.url().includes('/api/client/oms/returns') && r.ok());
    await signIn();
    await loaded; // the last list of the dashboard: a guide that comes back would be open by now
    await expect(page.locator('#client-portal-root')).toBeVisible();
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
    await saveAsRead(auth, CLIENT_EMAIL, DEMO_PASSWORD, SHOP_GUIDE_ID);
  }
});
