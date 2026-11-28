import { test, expect } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { ZERO_UUID } from '../../lib/api';
import { as, getJson, list, src, num } from './_rg';

// covers: RG-F4-001..009 (sprint fix-agent F4: billing / finance). Read-only, or requests that must be rejected.

test.describe('RG-F4 billing and finance fixes', () => {
  test('[RG-F4-001] invoice header total equals the sum of its lines (+VAT/discount) @blocking @P0', async () => {
    note('S: sprint F4 item 1 / SYS-PRF-001', 'for every checked invoice: totalAmount = (Σ lines − discount) + VAT, within 0.01');
    const c = await as('SUPERADMIN');
    const rows = await list(c, 'billing/invoices?limit=50');
    if (!rows.length) blocked('no invoices on staging');
    const bad: string[] = [];
    for (const r of rows.slice(0, 40)) {
      const inv = (await getJson(c, `billing/invoices/${r.id}`)).data;
      const lines = inv?.lines ?? [];
      if (!lines.length) continue;
      const sub = lines.reduce((s: number, l: any) => s + num(l.totalPrice), 0);
      const disc = inv.discountType === 'fixed' ? Math.min(num(inv.discountValue), sub) : inv.discountType === 'percentage' ? (sub * num(inv.discountValue)) / 100 : 0;
      const exp = (sub - disc) * (1 + num(inv.vatPercentage) / 100);
      if (Math.abs(exp - num(inv.totalAmount)) > 0.011) bad.push(`${inv.invoiceNumber}: header ${inv.totalAmount} vs lines ${exp.toFixed(2)}`);
    }
    // Drifted legacy rows are repaired by POST billing/invoices/:id/recompute-totals (admin, idempotent).
    expect(bad, 'invoices whose header differs from their lines').toEqual([]);
  });

  test('[RG-F4-002] finance overview is reported in USD with no raw mixed-currency sum @blocking @P0', async () => {
    note('S: sprint F4 item 2 / V-040', 'overview.currency = USD, amounts numeric, fxRate/excludedNonUsdRows present');
    const c = await as('SUPERADMIN');
    const r = await getJson(c, 'finance/overview');
    expect(r.status).toBeLessThan(300);
    expect(r.data.currency).toBe('USD');
    expect(r.data).toHaveProperty('excludedNonUsdRows');
    expect(Number.isFinite(num(r.data.totalPendingCod))).toBeTruthy();
  });

  test('[RG-F4-003] COD remittance before collection is rejected with 4xx @blocking @P0', async () => {
    note('S: sprint F4 item 3 / UT-FIN-002', 'confirm-remittance on an uncollected COD record → 400, never 2xx/5xx');
    const c = await as('SUPERADMIN');
    const rows = await list(c, 'finance/cod?limit=100');
    const open = rows.find((x) => !x.carrierCollectedAt && !x.carrierRemittedAt && !x.creditedToAccountAt);
    if (!open) blocked('no uncollected COD record to probe');
    const r = await c.api.post(`finance/cod/${open.id}/confirm-remittance`, { headers: c.h, data: {} });
    expect(r.status()).toBe(400);
    expect(await r.text()).toMatch(/collected/i);
  });

  test('[RG-F4-004] shipping_fee_timing policy is read by the shipping-fee charge @blocking @P0', async () => {
    note('S: sprint F4 item 4 / UT-FIN-006', 'recordShippingFeeCharge reads financial policy shipping_fee_timing');
    const s = src('backend/src/modules/financial/financial-transactions.service.ts');
    expect(s).toMatch(/shipping_fee_timing/);
    expect(s).toMatch(/shippingFeeTimingFrom\(/);
  });

  test('[RG-F4-005] carrier cost adjustment requires a reason (400) @blocking @P0', async () => {
    note('S: sprint F4 item 5', 'POST oms/orders/:id/adjust-carrier-cost without reason → 400 naming reason');
    const c = await as('SUPERADMIN');
    const r = await c.api.post(`oms/orders/${ZERO_UUID}/adjust-carrier-cost`, { headers: c.h, data: { carrierCostUsd: 1 } });
    expect(r.status()).toBe(400);
    expect(await r.text()).toMatch(/reason/i);
    const r2 = await c.api.post(`oms/orders/${ZERO_UUID}/adjust-carrier-cost`, { headers: c.h, data: { carrierCostUsd: 1, reason: '   ' } });
    expect(r2.status()).toBe(400);
  });

  test('[RG-F4-006] client invoice payloads expose no carrier cost, margin or SYP internals @blocking @P0', async () => {
    note('S: sprint F4 item 6', 'client billing invoices + breakdown JSON contain no carrierCost/margin/profit keys');
    const c = await as('CLIENTADMIN');
    const rows = await list(c, 'client/billing/invoices');
    if (!rows.length) blocked('client has no invoices');
    const leaks: string[] = [];
    for (const r of rows.slice(0, 5)) {
      for (const p of [`client/billing/invoices/${r.id}`, `client/billing/invoices/${r.id}/breakdown`]) {
        const t = (await getJson(c, p)).text;
        if (/carrierCost|carrier_cost|margin|profit|"syp|fxRate/i.test(t)) leaks.push(p);
      }
    }
    expect(leaks).toEqual([]);
  });

  test('[RG-F4-007] cancelled invoices cannot be edited (4xx) @blocking @P0', async () => {
    note('S: sprint F4 item 7', 'PATCH invoice / add line / patch order item on a cancelled invoice → 4xx');
    const c = await as('SUPERADMIN');
    const rows = await list(c, 'billing/invoices?status=cancelled&limit=5');
    const inv = rows.find((x) => x.status === 'cancelled');
    if (!inv) blocked('no cancelled invoice on staging');
    const a = await c.api.patch(`billing/invoices/${inv.id}`, { headers: c.h, data: { vatPercentage: 1 } });
    const b = await c.api.post(`billing/invoices/${inv.id}/lines`, { headers: c.h, data: { description: 'QA-x', quantity: 1, unitPrice: 1 } });
    for (const r of [a, b]) { expect(r.status()).toBeGreaterThanOrEqual(400); expect(r.status()).toBeLessThan(500); }
    const d = await c.api.post(`billing/invoices/${inv.id}/recompute-totals`, { headers: c.h, data: {} });
    expect(d.status()).toBe(400);
  });

  test('[RG-F4-008] retired billing-cycle notices are no longer generated @blocking @P0', async () => {
    note('S: sprint F4 item 8 / A-07 / E2E-BIL-008', 'cycle expiry/renewed/suspended notice generators are gated off');
    expect(src('backend/src/modules/billing/billing-expiry-reminder.service.ts')).toMatch(/BILLING_CYCLE_NOTICES_ENABLED/);
    expect(src('backend/src/modules/billing/billing-notifications.service.ts')).toMatch(/cycleNoticesEnabled\(\)\) return/);
  });

  test('[RG-F4-009] billing/finance endpoints answer 4xx, not 5xx, on unknown ids and bad input @blocking @P0', async () => {
    note('S: sprint F4 item 9', 'unknown invoice/COD ids and invalid order-item bodies → 4xx');
    const c = await as('SUPERADMIN');
    const calls = [
      c.api.get(`billing/invoices/${ZERO_UUID}`, { headers: c.h }),
      c.api.post(`billing/invoices/${ZERO_UUID}/recompute-totals`, { headers: c.h, data: {} }),
      c.api.patch(`billing/invoices/${ZERO_UUID}/order-items/${ZERO_UUID}`, { headers: c.h, data: { shippingFee: -1 } }),
      c.api.post(`finance/cod/${ZERO_UUID}/confirm-remittance`, { headers: c.h, data: {} }),
    ];
    const st = (await Promise.all(calls)).map((r) => r.status());
    expect(st.filter((s) => s >= 500), `statuses ${st}`).toEqual([]);
  });
});
