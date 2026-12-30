import { test, expect, type Page } from '@playwright/test';

import { sendFatihWebhook } from '../flows/helpers/carrier';
import { buildSettlement, codOf, setAvailableOnCodPage, test16Screenshot, type World } from '../flows/helpers/m16';
import { loginAdmin } from '../flows/helpers/ui';
import { approve, confirmInPortal, createLiraShop, expectShopFee, expectShopSettlement, openShop, orderInPortal, sendOut, setRate } from './helpers';

/**
 * J2 and J3: one lira order from the shop to its payment, on the real screens. COD 3,000, shipping $2.50, packing
 * $1.00, COD fee 1%. Made at 120, so the shop reads 300 as an estimate; the rate of the issue makes it final.
 */
const ROADS = [
  { name: 'issued at the global rate of 140', issueAt: '140', shipping: '350', net: '2,480' },
  { name: 'issued at the global rate of 150', issueAt: '150', shipping: '380', net: '2,440' },
  { name: 'issued at a special rate of 130 while the global rate is 140', issueAt: '140', special: '130', shipping: '330', net: '2,510' },
];

async function numberOf(page: Page): Promise<string> {
  return (await page.locator('main').getByText(/STL-[\w-]+/).first().textContent())!.match(/STL-[\w-]+/)![0];
}

test.describe('J2 the whole road of a lira order (browser)', () => {
  test.describe.configure({ timeout: 300_000 });
  let w: World;
  test.beforeAll(async ({ playwright }) => {
    const request = await playwright.request.newContext();
    w = await createLiraShop(request);
    await request.dispose();
  });

  for (const road of ROADS) {
    test(`${road.name}: shipping ${road.shipping} and ${road.net} SYP on every page, in the Excel and in the message`, async ({ browser, page, request }) => {
      await loginAdmin(page);
      await setRate(page, '120');
      const shop = await openShop(browser, w);
      const o = await orderInPortal(shop, w);
      await expectShopFee(shop, o.id, '300', 'Estimate');
      await confirmInPortal(shop, o);

      await setRate(page, '130');
      await approve(page, o);
      await sendOut(request, w, o);
      await sendFatihWebhook(request, { orderNumber: o.orderNumber, status: 'delivered' });
      await setAvailableOnCodPage(page, (await codOf(request, w, o.id)).id);
      await expectShopFee(shop, o.id, '300', 'Estimate');

      await setRate(page, road.issueAt);
      const id = await buildSettlement(page, w);
      if (road.special) {
        const box = page.getByTestId('settlement-rate-box');
        await box.getByText('Special rate for this settlement').click();
        await box.locator('#settlement-special-rate').fill(road.special);
        await box.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(page.getByTestId('settlement-rate-result')).toContainText(`Now: Emdad owes the client ${road.net} SYP`);
      }
      await expect(page.getByTestId('settlement-owes')).toHaveText(`Emdad owes the client ${road.net} SYP`);
      await expectShopFee(shop, o.id, '300', 'Estimate');
      await page.getByTestId('settlement-issue').click();
      await expect(page.getByTestId('issue-window')).toContainText(`${road.special ?? road.issueAt} SYP for one dollar`);
      await expect(page.getByTestId('issue-amount')).toHaveText(`Emdad owes the client ${road.net} SYP`);
      await page.getByTestId('issue-confirm').click();
      await expect(page.getByTestId('settlement-status')).toContainText('Issued');
      const number = await numberOf(page);
      await expectShopFee(shop, o.id, road.shipping, 'Final');
      await test16Screenshot(shop, `road-${road.net}-order`);
      await expectShopSettlement(shop, id, number, `Emdad owes you ${road.net} SYP`, road.net);

      // The rate moves after the issue: the amount does not.
      await setRate(page, road.issueAt === '150' ? '140' : '150');
      await page.goto(`/finance/settlements/${id}`);
      await expect(page.getByTestId('settlement-owes')).toHaveText(`Emdad owes the client ${road.net} SYP`);
      await page.getByTestId('settlement-payment-reference').fill(`R-${road.net}`);
      await page.getByTestId('settlement-settle').click();
      await expect(page.getByTestId('settlement-status')).toContainText('Settled');
      await expect(page.getByTestId('settlement-owes')).toHaveText(`Emdad owes the client ${road.net} SYP`);
      await test16Screenshot(page, `road-${road.net}-paid`);

      await expectShopSettlement(shop, id, number, `Emdad paid you ${road.net} SYP`, road.net);
      await shop.goto(`/settlements/${id}`);
      await expect(shop.getByTestId('client-settlement-status')).toHaveText('Settled');
      await test16Screenshot(shop, `road-${road.net}-shop`);
      await shop.context().close();
    });
  }
});
