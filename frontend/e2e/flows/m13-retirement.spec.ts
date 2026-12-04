import { test, expect } from '@playwright/test';

import { ACME_ID, api, ensureAcmePlan } from './helpers/setup';
import { ADMIN_URL, CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/**
 * Milestone 13 (D-001): the flows stack runs with the settlements switch on, so the old invoice, ledger
 * and payout pages are read-only history and their writes are refused. Nothing is deleted.
 */
test.describe('M13 retirement (browser, switch on)', () => {
  test('FIN-0171 FIN-0172 FIN-0175 FIN-0130 old invoices stay readable; no new invoice can be previewed or created', async ({ page, request }) => {
    await ensureAcmePlan(request);
    expect(Array.isArray(await api<any>(request, 'GET', '/billing/invoices').then((r) => r.items ?? r))).toBe(true);

    await loginAdmin(page);
    await page.goto('/billing/invoices');
    await expect(page.getByTestId('legacy-finance-notice')).toContainText('Read-only history');
    await expect(page.getByRole('button', { name: 'New on-demand invoice' })).toHaveCount(0);
    await page.goto('/billing/invoices/on-demand');
    await expect(page.getByRole('button', { name: 'Show storage used' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Preview', exact: true })).toHaveCount(0);
    await page.goto('/billing/charge-rules');
    await expect(page.getByTestId('legacy-finance-notice')).toContainText('This page is retired');

    const login = await request.post(`${ADMIN_URL}/api/auth/login`, { data: { email: 'superadmin@emdad.example', password: 'demo123' } });
    const token = (await login.json()).data.access_token as string;
    const refused = await request.post(`${ADMIN_URL}/api/billing/invoices/ad-hoc`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { companyId: ACME_ID },
    });
    expect(refused.status()).toBe(403);
    expect(await refused.text()).toContain('replaced by settlements');
  });

  test('FIN-0173 FIN-0174 FIN-0145 the client finances page keeps the history and offers no payout request', async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1400, height: 1000 } });
    const client = await ctx.newPage();
    await loginClient(client);
    await client.goto('/finances');
    await expect(client.getByTestId('legacy-finance-notice')).toContainText('Read-only history');
    await expect(client.getByRole('button', { name: 'Request Payout' })).toHaveCount(0);
    await client.goto('/invoices');
    await expect(client.getByTestId('legacy-finance-notice')).toBeVisible();
    await ctx.close();
  });
});
