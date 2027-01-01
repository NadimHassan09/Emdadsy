import { expect, request, type Locator, type Page } from '@playwright/test';

import { WHATS_NEW } from '../../../src/data/whats-new';

/** Demo seed logins (backend/prisma/seed.ts); the flows only run against local or CI stacks. */
export const ADMIN_EMAIL = 'superadmin@emdad.example';
export const CLIENT_EMAIL = 'client@acme.example';
export const DEMO_PASSWORD = 'demo123';

export const ADMIN_URL = process.env.ADMIN_URL ?? 'http://127.0.0.1:28080';
export const CLIENT_URL = process.env.CLIENT_URL ?? 'http://127.0.0.1:28081';

/** client-frontend/src/data/shop-guide.ts. Written here because the browser container only holds `frontend`; its unit test compares them. */
export const SHOP_GUIDE_ID = '2027-01-01-lira-guide';

const read = new Set<string>();

/** Saves on the account what it has read, without touching the page's own sign-in. */
export async function saveAsRead(authUrl: string, email: string, password: string, id: string) {
  const own = await request.newContext();
  try {
    const login = await own.post(`${authUrl}/login`, { data: { email, password } });
    expect(login.ok(), `sign in to close the window of the update: HTTP ${login.status()}`).toBeTruthy();
    const res = await own.post(`${authUrl}/whats-new-seen`, {
      headers: { Authorization: `Bearer ${(await login.json()).data.access_token}` },
      data: { id },
    });
    expect(res.ok(), `close the window of the update: HTTP ${res.status()}`).toBeTruthy();
  } finally {
    await own.dispose();
  }
}

/** This account has read the note or the guide of the update, so its window does not cover the pages the flows click on. */
async function closeOnce(authUrl: string, email: string, password: string, id: string) {
  if (read.has(email)) return;
  await saveAsRead(authUrl, email, password, id);
  read.add(email);
}

/** Sign in to the admin portal through its login page. */
export async function loginAdmin(page: Page, email = ADMIN_EMAIL) {
  if (WHATS_NEW) await closeOnce(`${ADMIN_URL}/api/auth`, email, DEMO_PASSWORD, WHATS_NEW.id);
  await page.goto(`${ADMIN_URL}/login`);
  await page.locator('input[type="email"], input[name="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** Sign in to the client portal through its login page. */
export async function loginClient(page: Page, email = CLIENT_EMAIL, password = DEMO_PASSWORD) {
  await closeOnce(`${CLIENT_URL}/api/client/auth`, email, password, SHOP_GUIDE_ID);
  await page.goto(`${CLIENT_URL}/login`);
  const emailBox = page.locator('input[type="email"]').first();
  await emailBox.waitFor();
  await emailBox.fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

/** P-005: the client lists are searched by name, not plain drop-downs. Picks a client by its id. */
export async function pickClient(page: Page, field: Locator, companyId: string) {
  await field.click();
  await page.locator(`[role="option"][data-value="${companyId}"]`).click();
}
