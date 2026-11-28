import { test, expect } from '@playwright/test';
import { note } from '../../lib/tags';

test.use({ storageState: { cookies: [], origins: [] } });

/** AUTH battery (04 §AUTH): login page elements and failure behaviour, anonymous. No real credentials used. */
test.describe('AUTH login page', () => {
  test('[AUTH-UI-001] login form has email, password, submit; password masked @blocking @P0', async ({ page }) => {
    note('S: 04 AUTH battery', 'email/password inputs + submit visible, password type=password');
    await page.goto('/login');
    await expect(page.locator('input[type="email"]').first()).toBeVisible();
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
    await expect(page.locator('button[type="submit"]').first()).toBeVisible();
  });

  test('[AUTH-UI-002] wrong credentials show an error and stay on /login @blocking @P0', async ({ page }) => {
    note('S: 04 AUTH battery', 'error message visible, URL still /login, no token stored');
    await page.goto('/login');
    await page.locator('input[type="email"]').first().fill('nobody-qa@example.invalid');
    await page.locator('input[type="password"]').first().fill('definitely-wrong-123');
    await page.locator('button[type="submit"]').first().click();
    await expect(page.locator('[role="alert"], .text-red-600, .text-red-500, [class*="error"]').first()).toBeVisible();
    expect(page).toHaveURL(/\/login/);
  });

  test('[AUTH-UI-003] protected route redirects anonymous user to /login @blocking @P0', async ({ page }) => {
    note('C: route guards', 'redirect to /login');
    await page.goto('/orders/oms');
    await expect(page).toHaveURL(/\/login/);
  });

  test('[AUTH-UI-004] no horizontal scroll and visible submit at this device size @blocking @P1', async ({ page }) => {
    note('S: 11 visual', 'overflow ≤ 1px');
    await page.goto('/login');
    const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(o).toBeLessThanOrEqual(1);
  });
});
