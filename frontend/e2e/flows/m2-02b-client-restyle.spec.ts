import { test, expect, type BrowserContext, type Page } from '@playwright/test';

import { ACME_ID, api, createWaitingOrder, ensureAcmePlan } from './helpers/setup';
import { CLIENT_URL, loginAdmin, loginClient, pickClient } from './helpers/ui';

/**
 * M2-02 PR 2b (REMAINING-WORK-AGREED.md section 10): the restyled client pages fit a phone.
 * B1 at 375px the order detail, create / edit and settlements pages have no horizontal overflow.
 * B2 the same pages in Arabic render right-to-left, also without overflow.
 * Restyle only: the existing flows (m11 client side, m1-01b, m1-07, m1-01, m7, m14) stay the regression gate.
 */

const PHONE = { width: 375, height: 812 };
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** An issued settlement for Acme (+50 and -10 custom lines), made through the admin page like m11. */
async function issuedSettlementId(page: Page): Promise<string> {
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
  const id = page.url().split('/').pop()!;
  await page.getByTestId('settlement-issue').click();
  await expect(page.getByTestId('settlement-status')).toContainText('Issued');
  return id;
}

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const sizes = await page.evaluate(() => ({
    scroll: document.scrollingElement!.scrollWidth,
    inner: window.innerWidth,
  }));
  expect(sizes.scroll, `${label}: no horizontal overflow at ${sizes.inner}px`).toBeLessThanOrEqual(sizes.inner);
}

type Target = { label: string; path: string; ready: (page: Page) => Promise<void> };

function targets(orderId: string, settlementId: string): Target[] {
  return [
    {
      label: 'order detail',
      path: `/ecommerce-orders/${orderId}`,
      ready: (p) => expect(p.getByTestId('client-edit-order')).toBeVisible(),
    },
    {
      label: 'create order',
      path: '/ecommerce-orders/new',
      ready: (p) => expect(p.locator('#create-client-oms')).toBeVisible(),
    },
    {
      label: 'edit order',
      path: `/ecommerce-orders/${orderId}/edit`,
      ready: (p) => expect(p.locator('#create-client-oms')).toBeVisible(),
    },
    {
      label: 'settlements list',
      path: '/settlements',
      ready: (p) => expect(p.getByTestId('client-settlements-table')).toBeVisible(),
    },
    {
      label: 'settlement detail',
      path: `/settlements/${settlementId}`,
      ready: (p) => expect(p.getByTestId('client-settlement-owes')).toBeVisible(),
    },
  ];
}

async function setup(browser: import('@playwright/test').Browser, page: Page, request: import('@playwright/test').APIRequestContext) {
  await ensureAcmePlan(request);
  const order = await createWaitingOrder(request);
  await loginAdmin(page);
  const settlementId = await issuedSettlementId(page);
  const ctx: BrowserContext = await browser.newContext({ baseURL: CLIENT_URL, viewport: PHONE });
  const client = await ctx.newPage();
  await loginClient(client);
  return { ctx, client, list: targets(order.orderId, settlementId) };
}

test.describe('M2-02b client restyle (browser)', () => {
  test('B1 at 375px the order detail, create / edit and settlements pages do not overflow sideways', async ({ browser, page, request }) => {
    const { ctx, client, list } = await setup(browser, page, request);
    for (const target of list) {
      await client.goto(target.path);
      await target.ready(client);
      await expectNoHorizontalOverflow(client, target.label);
    }
    await ctx.close();
  });

  test('B2 the same pages in Arabic render right-to-left without overflow', async ({ browser, page, request }) => {
    const { ctx, client, list } = await setup(browser, page, request);
    // The language is the portal's own setting; the layout applies dir="rtl" from it on load.
    await client.evaluate(() => {
      window.localStorage.setItem('wms-ui-language', 'AR');
      window.localStorage.setItem('client-ui-language', 'AR');
    });
    for (const target of list) {
      await client.goto(target.path);
      await target.ready(client);
      await expect(client.locator('html')).toHaveAttribute('dir', 'rtl');
      await expect(client.locator('main [dir="rtl"]').first()).toBeVisible();
      await expectNoHorizontalOverflow(client, `${target.label} (Arabic)`);
    }
    await ctx.close();
  });
});
