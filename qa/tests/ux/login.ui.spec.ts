import { test, expect } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { creds, type Role } from '../../lib/env';

/**
 * 12 UX on the login surface of BOTH portals (anonymous start). Credentials only via env (QA_SUPERADMIN_*, QA_CLIENTADMIN_*).
 * Runs once per app project; device variants of the same app are redundant so only desktop executes the session tests.
 */
test.use({ storageState: { cookies: [], origins: [] } });

const roleOf = (app: string): Role => (app === 'admin' ? 'SUPERADMIN' : 'CLIENTADMIN');
const desktopOnly = (info: any) => { if (!info.project.name.endsWith('-desktop')) test.skip(true, 'session test runs on desktop projects only'); };

async function fillAndSubmit(page: any, c: { email: string; password: string }) {
  await page.locator('input[type="email"]').first().fill(c.email);
  await page.locator('input[type="password"]').first().fill(c.password);
}

test.describe('UX login', () => {
  test('[UX-03] "Remember me" checkbox exists and is honest about its duration @nonblocking @P1', async ({ page }) => {
    note('O: owner example; S: 12 UX-03', 'login shows a "Remember me …" checkbox whose label states the duration (30 days)');
    await page.goto('/login');
    const label = page.getByText(/remember me|تذكرني/i).first();
    await expect(label, '"Remember me" control missing').toBeVisible();
    expect(await label.innerText(), 'label should state duration so the promise is checkable').toMatch(/\d+\s*days|\d+\s*يوم/i);
  });

  test('[UX-04] "Forgot password" is reachable from login @nonblocking @P1', async ({ page }) => {
    note('O: owner example; S: 12 UX-04; code: link hidden while GOOGLE_AUTH_UI_ENABLED is off', 'a "Forgot password?" control opens a reset form (email field)');
    await page.goto('/login');
    const link = page.getByText(/forgot password|نسيت كلمة المرور/i).first();
    if (!(await link.isVisible().catch(() => false))) blocked('feature hidden: "Forgot password" link only rendered when GOOGLE_AUTH_UI_ENABLED (SMTP dependency) — F');
    await link.click();
    await expect(page.locator('[role="dialog"] input[type="email"], form input[type="email"]').first()).toBeVisible();
  });

  test('[UX-05] Google sign-in/Sheets/OAuth UI hidden everywhere it is non-functional @nonblocking @P1', async ({ page }, info) => {
    note('O: GOOGLE_AUTH_UI_HIDDEN.md', 'no Google button on login; no Google/Drive/OAuth items in nav after login (checked in CT-C-008 for sheets)');
    await page.goto('/login');
    expect(await page.getByRole('button', { name: /google/i }).count() + await page.getByRole('link', { name: /google/i }).count(), 'Google sign-in visible').toBe(0);
    const c = creds(roleOf(info.project.metadata.app));
    if (!c) blocked('QA creds missing — cannot check in-app Google items (login surface assertion above stands)');
    desktopOnly(info);
    await fillAndSubmit(page, c!);
    await page.locator('button[type="submit"]').first().click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 });
    const nav = await page.locator('nav, aside').first().innerText();
    expect(nav, 'Google/Drive items in navigation').not.toMatch(/google drive|google oauth|google sheets/i);
  });

  test('[UX-TASK-018] Remember me persists across browser restart; logout ends it @nonblocking @P0', async ({ browser }, info) => {
    note('O: owner example exact promise', 'with "remember me" ticked, a NEW context seeded with the stored session still opens a protected page; after logout the same seed does not');
    desktopOnly(info);
    const c = creds(roleOf(info.project.metadata.app));
    if (!c) blocked('QA creds missing');
    const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.goto('/login');
    await fillAndSubmit(page, c!);
    const box = page.getByLabel(/remember me|تذكرني/i).first();
    if (await box.count()) await box.check();
    await page.locator('button[type="submit"]').first().click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 });
    const state = await ctx.storageState();
    await ctx.close();
    // "restart": new context with persisted (cookies + localStorage) state only; sessionStorage is lost by design
    const ctx2 = await browser.newContext({ baseURL: info.project.use.baseURL, ignoreHTTPSErrors: true, storageState: state });
    const p2 = await ctx2.newPage();
    await p2.goto('/', { waitUntil: 'networkidle' });
    expect(p2.url(), 'remembered session not restored after restart').not.toMatch(/\/login/);
    const out = await p2.getByRole('button', { name: /log ?out|sign ?out|تسجيل الخروج/i }).first();
    if (await out.count() === 0) { await p2.locator('header button, [aria-haspopup]').last().click().catch(() => undefined); }
    await p2.getByText(/log ?out|sign ?out|تسجيل الخروج/i).first().click();
    await p2.waitForURL(/\/login/, { timeout: 10_000 });
    const stateAfter = await ctx2.storageState();
    await ctx2.close();
    const ctx3 = await browser.newContext({ baseURL: info.project.use.baseURL, ignoreHTTPSErrors: true, storageState: stateAfter });
    const p3 = await ctx3.newPage();
    await p3.goto('/', { waitUntil: 'networkidle' });
    expect(p3.url(), 'after logout the browser must not auto-login').toMatch(/\/login/);
    await ctx3.close();
  });

  test('[UX-TASK-019] Forgot password end to end: form → clear message (no real email sent) @nonblocking @P2', async ({ page }) => {
    note('S: 12 UX-TASK-019', 'reset form accepts an email and shows a neutral confirmation; email delivery is verified by the owner (needs mailbox)');
    await page.goto('/login');
    const link = page.getByText(/forgot password|نسيت كلمة المرور/i).first();
    if (!(await link.isVisible().catch(() => false))) blocked('feature hidden (see UX-04): forgot-password link not rendered while SMTP/Google UI is disabled — F');
    await link.click();
    const email = page.locator('[role="dialog"] input[type="email"], form input[type="email"]').last();
    await email.fill('qa-nonexistent@example.invalid');
    await page.getByRole('button', { name: /send|submit|reset|إرسال/i }).last().click();
    await expect(page.locator('[role="alert"], [role="status"], .text-red-600, .text-green-700, [class*="success" i], [class*="error" i]').first(), 'no feedback after submitting reset').toBeVisible();
  });

  test('[UX-TASK-020] Google sign-in: UI hidden → verify refusal paths not exposed @nonblocking @P3', async ({ page }) => {
    note('S: 12 UX-TASK-020; O: feature hidden until Google Cloud verification', 'while hidden there is nothing to test; reported as BLOCKED(feature hidden)');
    await page.goto('/login');
    if ((await page.getByRole('button', { name: /google/i }).count()) === 0) blocked('feature hidden (isGoogleAuthUiEnabled=false) — F, retest when enabled');
    await page.getByRole('button', { name: /google/i }).first().click();
    await expect(page).not.toHaveURL(/error|403/);
  });
});
