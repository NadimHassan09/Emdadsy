import { test, expect } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { CLIENT_URL } from '../../lib/env';

/** F10 UI regression: client login page has its own <title> and the card is not clipped at 390px. Run in client-* projects. */
test.use({ storageState: { cookies: [], origins: [] } }); // the login page is only reachable when logged out
test('[RG-F10-101] client login: <title> set and no horizontal clipping at 390px @blocking @P0', async ({ page, browserName }) => {
  note('F10 PC001.4', 'document.title contains Sign in / تسجيل الدخول; scrollWidth <= viewport', []);
  void browserName;
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${CLIENT_URL}/login`, { waitUntil: 'domcontentloaded' }).catch(() => blocked('client portal not reachable'));
  await page.waitForTimeout(1200);
  expect(await page.title()).toMatch(/Sign in|تسجيل الدخول/);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, 'horizontal overflow on login').toBeLessThanOrEqual(1);
});
