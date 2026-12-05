import { test, expect } from '@playwright/test';
import { note } from '../../lib/tags';
import { ctx, call, why, blocked, itemsOf, num, QA, addr, tomorrow, cleaner } from '../flows-b/_h';

/** F10 regression pack: client portal confirmation lock, payload hygiene, tenant isolation, webhook URL checks. */
const LEAK = /carrierCost|carrier_cost|carrierCostUsd|margin|emdadProfit|rawResultMeta|carrierShipments/i;

test.describe('F10 client portal', () => {
  const clean = cleaner();
  test.afterAll(async () => { await clean.run(); });

  test('[RG-F10-001] after client confirmation the order can still be edited until approval (M1-07), status kept; detail has no carrier cost; B cannot read A @blocking @P0', async () => {
    note('F10 E2E-CLI-005', 'PATCH after /confirm is allowed until the admin approves and keeps the status (M1-07, D-131); GET detail and mutation responses carry no cost/margin keys; client B gets 403/404', []);
    const c = await ctx('CLIENTADMIN');
    const st = itemsOf((await call(c, 'GET', 'client/stock?limit=100')).data).find((s: any) => num(s.available ?? s.quantityAvailable ?? s.onHand ?? s.quantityOnHand) >= 2);
    const productId = st?.productId ?? st?.product?.id;
    if (!productId) blocked('client has no stocked product (available >= 2)');
    const ad = addr('حلب');
    const r = await call(c, 'POST', 'client/oms/orders', { requiredShipDate: tomorrow(), recipientName: 'Nadim Hassan', recipientPhone: '+963999000111', city: ad.governorate, district: ad.city, addressLine1: ad.neighborhood, addressLine2: ad.street, notes: `TEST ORDER ${QA}`, paymentMethod: 'COD', currency: 'USD', lines: [{ productId, requestedQuantity: 1, unitPrice: 20 }] });
    expect(r.status, why(r)).toBeLessThan(300);
    const id = r.data.id;
    clean.add(async () => { await call(c, 'POST', `client/oms/orders/${id}/cancel`, { reason: QA }); });
    expect(LEAK.test(r.text), 'create response leaks cost').toBe(false);
    const cf = await call(c, 'POST', `client/oms/orders/${id}/confirm`, {});
    expect(cf.status, why(cf)).toBeLessThan(300);
    expect(LEAK.test(cf.text), 'confirm response leaks cost').toBe(false);
    // M1-07 (D-131): until the admin approves, a client edit after confirming is allowed and keeps the status
    // (this check pinned "refused after confirm"). The lock after approval is covered by the backend tests.
    const ed = await call(c, 'PATCH', `client/oms/orders/${id}`, { notes: `TEST ORDER ${QA} edited after confirm` });
    expect(ed.status, `edit after confirm, before approval: ${why(ed)}`).toBeLessThan(300);
    expect(LEAK.test(ed.text), 'edit response leaks cost').toBe(false);
    expect((await call(c, 'GET', `client/oms/orders/${id}`)).data.status).toBe('confirmed_waiting_for_admin_approval');
    expect(LEAK.test((await call(c, 'GET', `client/oms/orders/${id}`)).text), 'detail leaks cost').toBe(false);
    const b = await ctx('CLIENTB');
    expect([401, 403, 404]).toContain((await call(b, 'GET', `client/oms/orders/${id}`)).status);
    expect([401, 403, 404]).toContain((await call(b, 'PATCH', `client/oms/orders/${id}`, { notes: 'x' })).status);
  });

  test('[RG-F10-002] status-summary counts add up to total and equal the order list total @blocking @P0', async () => {
    note('F10 E2E-CLI-002', 'sum(counts) === total', []);
    const c = await ctx('CLIENTADMIN');
    const s = await call(c, 'GET', 'client/oms/orders/status-summary');
    expect(s.status, why(s)).toBe(200);
    const counts = s.data?.counts;
    expect(counts && typeof counts === 'object', 'counts present').toBeTruthy();
    const sum = Object.values(counts as Record<string, number>).reduce((a, v) => a + Number(v), 0);
    expect(sum).toBe(Number(s.data.total));
  });

  test('[RG-F10-003] client webhook settings refuse http, localhost and private hosts @blocking @P0', async () => {
    note('F10 E2E-CLI-010', 'create webhook with unsafe URLs => 4xx', []);
    const c = await ctx('CLIENTADMIN');
    for (const url of ['http://example.com/hook', 'https://localhost/hook', 'https://127.0.0.1/hook', 'https://10.0.0.5/hook', 'https://192.168.1.10/h', 'https://169.254.169.254/x']) {
      const r = await call(c, 'POST', 'client/webhooks', { url });
      if (r.status === 404) blocked('client/webhooks route not available');
      expect(r.status, `${url}: ${why(r)}`).toBeGreaterThanOrEqual(400);
      expect(r.status).toBeLessThan(500);
    }
  });

  test('[RG-F10-004] tenant override params and headers are ignored for client lists @blocking @P0', async () => {
    note('F10 SEC-TEN', 'client A listing with companyId of B returns only A rows', []);
    const a = await ctx('CLIENTADMIN'); const b = await ctx('CLIENTB');
    const bMe = (await call(b, 'GET', 'client/auth/me')).data;
    const bCo = bMe?.companyId ?? bMe?.company?.id ?? bMe?.user?.companyId;
    if (!bCo) blocked('cannot resolve client B company');
    const bIds = new Set(itemsOf((await call(b, 'GET', 'client/oms/orders?limit=100')).data).map((o: any) => o.id));
    const r = await call(a, 'GET', `client/oms/orders?limit=100&companyId=${bCo}&clientId=${bCo}`, undefined, { 'x-company-id': bCo });
    if (r.status < 400) for (const o of itemsOf(r.data)) expect(bIds.has(o.id), 'B order leaked to A').toBe(false);
  });
});
