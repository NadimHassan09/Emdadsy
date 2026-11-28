import { chromium, type FullConfig } from '@playwright/test';
import fs from 'node:fs';
import { ADMIN_URL, CLIENT_URL, IGNORE_TLS, creds, assertStagingOnly, type Role } from './env';

/** UI login once per app → .auth/<app>.json. Missing creds → empty state (UI tests report BLOCKED). */
export default async function globalSetup(_c: FullConfig) {
  assertStagingOnly();
  fs.mkdirSync('.auth', { recursive: true });
  const browser = await chromium.launch();
  for (const [app, url, role] of [['admin', ADMIN_URL, 'SUPERADMIN'], ['client', CLIENT_URL, 'CLIENTADMIN']] as [string, string, Role][]) {
    const file = `.auth/${app}.json`;
    const c = creds(role);
    if (!c) { fs.writeFileSync(file, JSON.stringify({ cookies: [], origins: [] })); continue; }
    const ctx = await browser.newContext({ ignoreHTTPSErrors: IGNORE_TLS });
    const page = await ctx.newPage();
    await page.goto(`${url}/login`);
    await page.locator('input[type="email"]').first().fill(c.email);
    await page.locator('input[type="password"]').first().fill(c.password);
    await page.locator('button[type="submit"]').first().click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 });
    await ctx.storageState({ path: file });
    await ctx.close();
  }
  await browser.close();
}
