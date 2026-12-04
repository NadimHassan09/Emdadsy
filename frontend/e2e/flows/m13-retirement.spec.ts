import { test, expect } from '@playwright/test';

import { ACME_ID, api, ensureAcmePlan } from './helpers/setup';
import { ADMIN_URL, CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/**
 * Milestone 13 (D-001): the flows stack runs with the settlements switch on, so the old invoice, ledger
 * and payout pages are hidden and their writes are refused. Nothing is deleted.
 */
test.describe('M13 retirement (browser, switch on)', () => {
  test('FIN-0171 FIN-0172 FIN-0175 FIN-0130 the old money pages are hidden; no new invoice can be created and old rows stay stored', async ({ page, request }) => {
    await ensureAcmePlan(request);
    expect(Array.isArray(await api<any>(request, 'GET', '/billing/invoices').then((r) => r.items ?? r))).toBe(true);

    await loginAdmin(page);
    for (const old of ['/billing/invoices', '/billing/invoices/on-demand', '/billing/charge-rules', '/finance/overview', '/finance/payouts']) {
      await page.goto(old);
      await expect(page, `${old} is hidden`).toHaveURL(/\/finance\/settlements$/);
    }
    await expect(page.getByRole('link', { name: 'Carrier Costs' }).first()).toBeVisible();
    await expect(page.locator('nav a[href="/finance/overview"]')).toHaveCount(0);

    const login = await request.post(`${ADMIN_URL}/api/auth/login`, { data: { email: 'superadmin@emdad.example', password: 'demo123' } });
    const token = (await login.json()).data.access_token as string;
    const refused = await request.post(`${ADMIN_URL}/api/billing/invoices/ad-hoc`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { companyId: ACME_ID },
    });
    expect(refused.status()).toBe(403);
    expect(await refused.text()).toContain('replaced by settlements');
  });

  test('FIN-0173 FIN-0174 FIN-0145 the client portal hides balances, payouts and invoices', async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1400, height: 1000 } });
    const client = await ctx.newPage();
    await loginClient(client);
    for (const old of ['/finances', '/invoices']) {
      await client.goto(old);
      await expect(client, `${old} is hidden`).toHaveURL(/\/settlements$/);
    }
    await expect(client.locator('a[href="/finances"], a[href="/invoices"]')).toHaveCount(0);
    await expect(client.getByRole('button', { name: 'Request Payout' })).toHaveCount(0);
    await ctx.close();
  });
});
