import { expect, type Locator, type Page } from '@playwright/test';

/** Demo seed logins (backend/prisma/seed.ts); the flows only run against local or CI stacks. */
export const ADMIN_EMAIL = 'superadmin@emdad.example';
export const CLIENT_EMAIL = 'client@acme.example';
export const DEMO_PASSWORD = 'demo123';

export const ADMIN_URL = process.env.ADMIN_URL ?? 'http://127.0.0.1:28080';
export const CLIENT_URL = process.env.CLIENT_URL ?? 'http://127.0.0.1:28081';

/** Sign in to the admin portal through its login page. */
export async function loginAdmin(page: Page, email = ADMIN_EMAIL) {
  await page.goto(`${ADMIN_URL}/login`);
  await page.locator('input[type="email"], input[name="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** Sign in to the client portal through its login page. */
export async function loginClient(page: Page, email = CLIENT_EMAIL) {
  await page.goto(`${CLIENT_URL}/login`);
  const emailBox = page.locator('input[type="email"]').first();
  await emailBox.waitFor();
  await emailBox.fill(email);
  await page.locator('input[type="password"]').first().fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

/** P-005: the client lists are searched by name, not plain drop-downs. Picks a client by its id. */
export async function pickClient(page: Page, field: Locator, companyId: string) {
  await field.click();
  await page.locator(`[role="option"][data-value="${companyId}"]`).click();
}
