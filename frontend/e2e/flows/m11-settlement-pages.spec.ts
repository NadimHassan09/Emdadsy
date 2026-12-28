import { readFileSync } from 'node:fs';

import { test, expect, type Page } from '@playwright/test';

import { ACME_ID, api, ensureAcmePlan } from './helpers/setup';
import { CLIENT_URL, loginAdmin, loginClient, pickClient } from './helpers/ui';

/**
 * Milestone 11 owner checklist (settlement pages), clicked in the real admin and client portals with the
 * go-live switch on. Until part B (FIN-0094) lines are custom lines. Labels come from SettlementDetailPage,
 * SettlementStatementView, FinanceDashboardPage, the client SettlementsPages and OmsCodPage.
 */

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A Draft for Acme with +50 (compensation) and −10 (storage): net 40 owed to the client. */
async function draftWithLines(page: Page): Promise<{ id: string; number: string }> {
  await page.goto('/finance/settlements');
  await page.getByTestId('settlement-new-open').click(); // v5: the create form opens in a side sheet
  await pickClient(page, page.getByTestId('settlement-new-company'), ACME_ID);
  await page.getByTestId('settlement-create').click();
  await expect(page).toHaveURL(/\/finance\/settlements\/[0-9a-f-]{36}$/);
  for (const [d, a, r] of [
    [`Compensation ${unique()}`, '50', 'lost parcel'],
    [`Storage ${unique()}`, '-10', 'extra pallets'],
  ]) {
    await page.getByTestId('settlement-custom-description').fill(d);
    await page.getByTestId('settlement-custom-amount').fill(a);
    await page.getByTestId('settlement-custom-reason').fill(r);
    await page.getByTestId('settlement-custom-add').click();
    await expect(page.getByText(d, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByTestId('settlement-net')).toHaveText('40.00');
  const id = page.url().split('/').pop()!;
  const number = (await api<{ number: string }>(page.request, 'GET', `/finance/settlements/${id}`)).number;
  return { id, number };
}

/** P-007: the print page offers the PDF the server made; it is downloaded under the settlement's number. */
async function expectSettlementPdf(page: Page, number: string): Promise<void> {
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download PDF' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(new RegExp(`^${number}_.+\\.pdf$`));
  expect(readFileSync(await file.path()).subarray(0, 5).toString()).toBe('%PDF-');
}

test.describe('M11 settlement pages (browser)', () => {
  test.beforeAll(async ({ request }) => {
    await ensureAcmePlan(request);
    const features = await api<{ settlementsEnabled: boolean }>(request, 'GET', '/finance/features');
    expect(features.settlementsEnabled, 'the e2e stack runs with the settlements switch on').toBe(true);
  });

  test('FIN-0124 FIN-0125 FIN-0218 the admin statement tabs agree, export Excel and print', async ({ page, request }) => {
    await loginAdmin(page);
    const { id, number } = await draftWithLines(page);
    // The choice is kept on the client, so a repeated run starts from the standard one.
    await api(request, 'PUT', `/finance/settlements/${id}/pdf-layout`, { sort: 'status', dir: 'asc', group: 'none' });

    // Admin sign: − means Emdad owes the client.
    await expect(page.getByTestId('statement-overview-net')).toHaveText('-40.00');
    await page.getByTestId('statement-tab-summary').click();
    await expect(page.getByTestId('statement-summary-net')).toHaveText('-40.00');
    // Owner 2026-12-07: no By type tab; the per-type tables are always on the page.
    await expect(page.getByTestId('statement-tab-tables')).toHaveCount(0);
    await expect(page.getByTestId('statement-table-other')).toContainText('lost parcel');

    const download = page.waitForEvent('download');
    await page.getByTestId('settlement-export').click();
    expect((await download).suggestedFilename()).toMatch(new RegExp(`^settlement-${number}.*\\.xlsx$`));

    await page.getByTestId('settlement-print-link').click();
    await expect(page).toHaveURL(new RegExp(`/finance/settlements/${id}/print$`));
    await expect(page.getByTestId('settlement-print-area')).toContainText(number);
    await expect(page.getByTestId('settlement-print-result')).toHaveText('Emdad owes the client $40.00');
    await expect(page.getByTestId('statement-summary')).toBeVisible();

    await page.goto(`/finance/settlements/${id}/print?copy=client`);
    await expectSettlementPdf(page, number);
    // P-007: a choice remakes the PDF at once, and is kept for the client only when it is saved.
    const remade = page.waitForResponse((r) => r.url().includes('client-copy.pdf') && r.url().includes('group=city'));
    await page.getByTestId('pdf-group').selectOption('city');
    expect((await remade).status()).toBe(200);
    await page.reload();
    await expect(page.getByTestId('pdf-group')).toHaveValue('none');
    await page.getByTestId('pdf-group').selectOption('city');
    const saved = page.waitForResponse((r) => r.url().endsWith('/pdf-layout') && r.request().method() === 'PUT');
    await page.getByTestId('pdf-save-default').click();
    expect((await saved).status()).toBe(200);
    await page.reload();
    await expect(page.getByTestId('pdf-group')).toHaveValue('city');
    await expectSettlementPdf(page, number);
  });

  test('FIN-0141 FIN-0142 Q-36 the client is notified on issue and sees the same net with its own sign', async ({ page, browser }) => {
    await loginAdmin(page);
    const { id, number } = await draftWithLines(page);

    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1400, height: 1000 } });
    const client = await ctx.newPage();
    await loginClient(client);
    // A Draft is never shown to the client.
    await client.goto(`/settlements/${id}`);
    await expect(client.getByText('Settlement not found.')).toBeVisible();

    await page.getByTestId('settlement-issue').click();
    await expect(page.getByTestId('settlement-status')).toContainText('Issued');

    await client.goto('/notifications');
    await client.getByText(`Settlement ${number} issued`).first().click();
    await expect(client).toHaveURL(new RegExp(`/settlements/${id}$`));
    await expect(client.getByTestId('client-settlement-owes')).toHaveText('Emdad owes you $40.00');
    await expect(client.getByTestId('client-statement-overview-net')).toHaveText('40.00');
    await client.getByTestId('client-statement-tab-summary').click();
    await expect(client.getByTestId('client-statement-summary-net')).toHaveText('40.00');
    await expect(client.getByText(/carrier cost|margin/i)).toHaveCount(0);

    const download = client.waitForEvent('download');
    await client.getByTestId('client-settlement-export').click();
    expect((await download).suggestedFilename()).toMatch(new RegExp(`^settlement-${number}.*\\.xlsx$`));

    await client.getByTestId('client-settlement-print-link').click();
    await expect(client).toHaveURL(new RegExp(`/settlements/${id}/print$`));
    await expectSettlementPdf(client, number);

    await client.goto('/settlements');
    await expect(client.getByRole('row').filter({ hasText: number }).getByTestId('client-settlement-row-net')).toHaveText('40.00');
    await ctx.close();

    // The admin reads the same amount with the opposite sign.
    await page.goto(`/finance/settlements/${id}`);
    await expect(page.getByTestId('statement-overview-net')).toHaveText('-40.00');
  });

  test('FIN-0121 FIN-0123 the dashboard opens the filtered list, which shows totals', async ({ page }) => {
    await loginAdmin(page);
    await page.goto('/finance/settlements');
    await page.getByTestId('settlements-dashboard-link').click();
    await expect(page).toHaveURL(/\/finance\/settlements\/dashboard$/);
    await expect(page.getByRole('heading', { name: 'Finance dashboard' })).toBeVisible();
    await expect(page.getByTestId('dashboard-amount-emdad-owes')).toContainText('$');
    await page.getByTestId('dashboard-card-emdad-owes').click();
    await expect(page).toHaveURL(/\/finance\/settlements\?status=issued/);
    await expect(page.getByTestId('settlement-list-totals')).toBeVisible();
    await expect(page.getByTestId('settlement-list-net')).toHaveText(/^-?\d+\.\d{2}$/);
  });

  test('FIN-0128 the COD page has a Settled card and the dashboard opens it filtered', async ({ page }) => {
    await loginAdmin(page);
    await page.goto('/finance/settlements/dashboard');
    await page.getByTestId('dashboard-card-pending').click();
    await expect(page).toHaveURL(/\/oms\/cod\?status=pending/);
    // v5: the status filter select also has a (hidden) "Settled" option; check the card in the status strip.
    await expect(page.getByRole('group', { name: 'COD status' }).getByText('Settled', { exact: true })).toBeVisible();
    // D-140: the totals cover delivered orders only; Invalid COD is not on the page any more.
    await expect(page.getByTestId('cod-amounts-line')).toContainText(/COD total \(delivered orders\): \$[\d,]+\.\d{2}/);
    await expect(page.getByTestId('cod-amounts-line')).not.toContainText('Invalid');
  });
});
