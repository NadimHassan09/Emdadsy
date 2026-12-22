import { test, expect, type Page } from '@playwright/test';

import { ACME_ID, api, ensureAcmePlan } from './helpers/setup';
import { loginAdmin, pickClient } from './helpers/ui';

/**
 * Milestone 10 part A owner checklist (settlement foundation), clicked in the real admin portal with
 * the go-live switch on (e2e-flows.sh sets FINANCE_SETTLEMENTS_ENABLED=true). Until part B plugs in
 * eligibility (FIN-0094), lines are custom lines. Labels come from SettlementsPage and
 * SettlementDetailPage.
 */

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function newDraft(page: Page): Promise<string> {
  await page.goto('/finance/settlements');
  await page.getByTestId('settlement-new-open').click(); // v5: the create form opens in a side sheet
  await pickClient(page, page.getByTestId('settlement-new-company'), ACME_ID);
  await page.getByTestId('settlement-create').click();
  await expect(page).toHaveURL(/\/finance\/settlements\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('settlement-status')).toContainText('Draft');
  return page.url().split('/').pop()!;
}

async function addCustomLine(page: Page, description: string, amount: string, reason: string) {
  await page.getByTestId('settlement-custom-description').fill(description);
  await page.getByTestId('settlement-custom-amount').fill(amount);
  await page.getByTestId('settlement-custom-reason').fill(reason);
  await page.getByTestId('settlement-custom-add').click();
  await expect(page.getByText(description, { exact: true })).toBeVisible();
}

test.describe('M10 settlements (browser)', () => {
  test.beforeAll(async ({ request }) => {
    await ensureAcmePlan(request);
    const features = await api<{ settlementsEnabled: boolean }>(request, 'GET', '/finance/features');
    expect(features.settlementsEnabled, 'the e2e stack runs with the settlements switch on').toBe(true);
  });

  test('FIN-0212 the Settlements menu opens the settlement list', async ({ page }) => {
    await loginAdmin(page);
    await page.getByRole('link', { name: 'Settlements' }).first().click();
    await expect(page).toHaveURL(/\/finance\/settlements$/);
    // v5: the empty state ("No settlements yet.") is a heading too, so match the page title exactly.
    await expect(page.getByRole('heading', { name: 'Settlements', exact: true })).toBeVisible();
  });

  test('FIN-0096 FIN-0097 FIN-0098 a draft gets signed custom lines, is issued, then settled with a payment reference and locks', async ({ page }) => {
    await loginAdmin(page);
    const id = await newDraft(page);

    // A custom line without a reason cannot be added.
    await page.getByTestId('settlement-custom-description').fill('Compensation');
    await page.getByTestId('settlement-custom-amount').fill('50');
    await expect(page.getByTestId('settlement-custom-add')).toBeDisabled();

    await addCustomLine(page, `Compensation ${unique()}`, '50', 'lost parcel');
    await addCustomLine(page, `Storage ${unique()}`, '-10', 'extra pallets');
    await expect(page.getByTestId('settlement-net')).toHaveText('40.00');
    await expect(page.getByTestId('settlement-owes')).toHaveText('Emdad owes the client $40.00');

    await page.getByTestId('settlement-issue').click();
    await expect(page.getByTestId('settlement-status')).toContainText('Issued');
    // On an Issued settlement removing a line needs a reason (the client sees it).
    await expect(page.getByTestId('settlement-line-remove').first()).toBeDisabled();

    await expect(page.getByTestId('settlement-settle')).toBeDisabled();
    const reference = `TRX-${unique()}`;
    await page.getByTestId('settlement-payment-reference').fill(reference);
    await page.getByTestId('settlement-settle').click();
    await expect(page.getByTestId('settlement-status')).toContainText('Settled');
    await expect(page.getByTestId('settlement-status')).toContainText(reference);
    await expect(page.getByTestId('settlement-custom-add')).toHaveCount(0);
    await expect(page.getByTestId('settlement-line-remove')).toHaveCount(0);
    await expect(page.getByTestId('settlement-cancel')).toHaveCount(0);
    await expect(page.getByTestId('settlement-history')).toContainText('Settled');

    // Reload: the result is saved.
    await page.goto(`/finance/settlements/${id}`);
    await expect(page.getByTestId('settlement-net')).toHaveText('40.00');
  });

  test('FIN-0095 FIN-0100 a line removed with a reason leaves the totals; an Issued settlement is cancelled with a reason', async ({ page }) => {
    await loginAdmin(page);
    await newDraft(page);
    await addCustomLine(page, `Keep ${unique()}`, '-5', 'monthly fee');
    const drop = `Drop ${unique()}`;
    await addCustomLine(page, drop, '20', 'goodwill credit');
    await expect(page.getByTestId('settlement-net')).toHaveText('15.00');

    await page.getByTestId('settlement-issue').click();
    await expect(page.getByTestId('settlement-status')).toContainText('Issued');
    await page.getByTestId('settlement-line-reason').fill('entered twice');
    await page.getByRole('row').filter({ hasText: drop }).getByTestId('settlement-line-remove').click();
    await expect(page.getByTestId('settlement-net')).toHaveText('-5.00');
    await expect(page.getByTestId('settlement-owes')).toHaveText('Client owes Emdad $5.00');
    await expect(page.getByTestId('settlement-history')).toContainText('entered twice');

    await expect(page.getByTestId('settlement-cancel')).toBeDisabled();
    await page.getByTestId('settlement-cancel-reason').fill('wrong period');
    await page.getByTestId('settlement-cancel').click();
    await expect(page.getByTestId('settlement-status')).toContainText('Cancelled');
    await expect(page.getByTestId('settlement-status')).toContainText('wrong period');
    await expect(page.getByTestId('settlement-issue')).toHaveCount(0);
  });
});
