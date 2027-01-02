import { test, expect, type Page } from '@playwright/test';

import { api, ensureAcmePlan } from './helpers/setup';
import { CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/**
 * Milestone 8 owner checklist (billing plan), clicked in the real admin and client portals.
 * Labels come from PlanFields, ClientsPage, BillingPlanEditPage, BillingPlanDetailPage and the
 * client BillingPage.
 */

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Fill one plan field by its stable input name (`{prefix}.{field}` or `{prefix}.rules.{type}.{key}`). */
async function planInput(page: Page, name: string, value: string) {
  const input = page.locator(`input[name="${name}"]`);
  await input.fill(value);
}

async function companyIdByName(request: Parameters<typeof api>[0], name: string): Promise<string> {
  const found = await api<any>(request, 'GET', `/companies?search=${encodeURIComponent(name)}`);
  const items: any[] = Array.isArray(found) ? found : (found?.items ?? found?.data ?? []);
  const company = items.find((c) => c.name === name);
  expect(company, `company ${name} was created`).toBeTruthy();
  return company.id;
}

test.describe('M8 billing plan (browser)', () => {
  test('FIN-0061 FIN-0066 a new company is created with its plan; the plan page shows it', async ({ page, request }) => {
    const name = `E2E Plan Co ${unique()}`;
    await loginAdmin(page);
    await page.goto('/clients?create=1');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Billing plan', { exact: true })).toBeVisible();

    await dialog.getByLabel(/^Name/).fill(name);
    await dialog.getByLabel(/^Contact email/).fill(`e2e-${unique()}@example.com`);
    await dialog.getByLabel(/^Country/).fill('SY');
    await dialog.getByLabel(/^City/).fill('Damascus');

    // A broken plan field is refused before anything is saved.
    await planInput(page, 'create-plan.cycleLengthDays', '0');
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(dialog).toBeVisible();

    await planInput(page, 'create-plan.cycleLengthDays', '30');
    await planInput(page, 'create-plan.fixedSubscriptionFee', '10');
    await planInput(page, 'create-plan.codFeePercent', '5');
    await planInput(page, 'create-plan.rules.oms.basePrice', '2');
    await planInput(page, 'create-plan.rules.oms.baseWeightKg', '5');
    await planInput(page, 'create-plan.rules.oms.baseUnits', '3');
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByText('Company created.')).toBeVisible();
    await expect(dialog).toBeHidden();

    const companyId = await companyIdByName(request, name);
    await page.goto(`/billing/plans/${companyId}`);
    await expect(page.getByText('Subscription per cycle')).toBeVisible();
    await expect(page.getByText(/10(\.00)?\s*USD/).first()).toBeVisible();
    await expect(page.getByText(/5(\.00)?% of collected COD/)).toBeVisible();
    await expect(page.getByText('$2.00 up to 5 kg / 3 units')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Edit plan' }).or(page.getByRole('button', { name: 'Edit plan' })).first()).toBeVisible();
  });

  test('FIN-0068 changing a price asks first, then saves with the settlement warning', async ({ page, request }) => {
    // A fresh company so the edit never touches the shared demo plan.
    const name = `E2E Plan Edit ${unique()}`;
    const rule = (basePrice: number) => ({
      baseWeightKg: 0, baseUnits: 0, basePrice, weightStepKg: 0, weightStepPrice: 0, unitStep: 0, unitStepPrice: 0,
    });
    const plan = { cycleLengthDays: 30, fixedSubscriptionFee: 10, codFeePercent: 5, rules: {
      inbound: rule(1), outbound: rule(1), oms: rule(2),
    } };
    await api(request, 'POST', '/companies', { name, contactEmail: `e2e-${unique()}@example.com`, country: 'SY', city: 'Damascus', plan });
    const companyId = await companyIdByName(request, name);

    await loginAdmin(page);
    await page.goto(`/billing/plans/${companyId}/edit`);
    await expect(page.locator('input[name="plan.rules.oms.basePrice"]')).toHaveValue(/^2(\.00?)?$/);

    // Saving without a change does not warn.
    await page.getByRole('button', { name: 'Save plan' }).click();
    await expect(page.getByText('Billing plan saved.')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/billing/plans/${companyId}$`));

    await page.goto(`/billing/plans/${companyId}/edit`);
    await expect(page.locator('input[name="plan.rules.oms.basePrice"]')).toHaveValue(/^2(\.00?)?$/);
    await planInput(page, 'plan.rules.oms.basePrice', '3');
    await page.getByRole('button', { name: 'Save plan' }).click();
    const confirm = page.getByRole('dialog');
    await expect(confirm.getByText('Change the plan now?')).toBeVisible();
    await expect(confirm.getByText('A settlement will be created')).toBeVisible();
    await confirm.getByRole('button', { name: 'Change plan and request settlement' }).click();
    await expect(page.getByText('Plan saved. A settlement was requested for the items under the old plan.')).toBeVisible();
    await expect(page.getByText('$3.00 up to 0 kg / 0 units')).toBeVisible();
  });

  test('FIN-0065 the old template and New plan links lead to the plans list and to New company', async ({ page }) => {
    await loginAdmin(page);
    await page.goto('/billing/templates');
    await expect(page).toHaveURL(/\/billing\/plans$/);
    await page.goto('/billing/plans/new');
    await expect(page).toHaveURL(/\/clients/);
    await expect(page.getByRole('dialog').getByText('Billing plan', { exact: true })).toBeVisible();
  });

  test('the New company window has one scroll bar', async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 800 });
    await loginAdmin(page);
    await page.goto('/billing/plans/new');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Billing plan', { exact: true })).toBeVisible();
    const scrollAreas = await dialog.evaluate((root) =>
      [...root.querySelectorAll('*')].filter(
        (el) =>
          el.tagName !== 'TEXTAREA' &&
          ['auto', 'scroll'].includes(getComputedStyle(el).overflowY) &&
          el.scrollHeight > el.clientHeight,
      ).length,
    );
    expect(scrollAreas).toBe(1);
  });

  test('FIN-0144 the client billing page shows the rates of each order type and the COD fee', async ({ browser, request }) => {
    await ensureAcmePlan(request);
    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1400, height: 1000 } });
    const client = await ctx.newPage();
    await loginClient(client);
    await client.goto('/billing');
    await expect(client.getByTestId('client-plan-rates')).toBeVisible();
    for (const type of ['inbound', 'outbound', 'oms']) {
      await expect(client.getByTestId(`client-plan-rate-${type}`)).toBeVisible();
    }
    await expect(client.getByTestId('client-plan-cod-fee')).toContainText('%');
    await expect(client.getByText('Total fees this cycle')).toBeVisible();
    await expect(client.getByText(/carrier cost/i)).toHaveCount(0);
    await ctx.close();
  });
});
