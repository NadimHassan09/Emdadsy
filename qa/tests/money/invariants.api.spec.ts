import { test, expect } from '@playwright/test';
import { newApi, login, auth, itemsOf, unwrap } from '../../lib/api';
import { currencyLeaks } from '../../lib/client-money';
import { note, blocked } from '../../lib/tags';

/**
 * Read-only data-consistency invariants over staging data (SYS-*). Money is USD-only (A-03, owner 15 Nov).
 * Rounding: owner wants a 3-mode setting (A-18) — until it exists we only check tolerance ≤ 0.01 per invoice and report the exact delta.
 */
const num = (v: unknown) => Number(String(v ?? '0'));
let token: string | null | undefined;
async function admin() {
  const api = await newApi();
  token ??= await login(api, 'SUPERADMIN');
  if (!token) blocked('QA_SUPERADMIN_* not set');
  return { api, h: auth(token!) };
}

test.describe('SYS money invariants', () => {
  test('[SYS-BIL-001] invoice header grandTotal equals sum of line totals (± VAT/discount) @blocking @P0', async () => {
    note('S: invoice redesign spec; C: billing.ts BillingInvoiceRow', 'for every non-cancelled invoice: |grandTotal − (Σ lines − discount + VAT)| ≤ 0.01', ['A-18']);
    const { api, h } = await admin();
    const bad: string[] = [];
    const list = itemsOf(unwrap(await (await api.get('billing/invoices?limit=100', { headers: h })).json()));
    for (const inv of list.filter((i) => i.status !== 'cancelled')) {
      const d = unwrap(await (await api.get(`billing/invoices/${inv.id}`, { headers: h })).json());
      const lines = (d.lines ?? []) as any[];
      if (!lines.length) continue;
      const sum = lines.reduce((s, l) => s + num(l.totalPrice ?? l.total ?? l.amount), 0);
      const expected = sum - num(d.discountAmount) + num(d.vatAmount);
      if (Math.abs(expected - num(d.grandTotal)) > 0.011) bad.push(`${d.invoiceNumber}: header ${d.grandTotal} vs lines ${expected.toFixed(2)}`);
    }
    expect(bad, 'invoices whose header ≠ lines (known candidate: INV-2026-00026 25.75 vs 22.75)').toEqual([]);
  });

  test('[SYS-BIL-002] subtotal = Σ lines on every non-cancelled invoice @blocking @P1', async () => {
    note('C: BillingInvoiceRow.subtotalAmount', '|subtotal − Σ lines| ≤ 0.01');
    const { api, h } = await admin();
    const bad: string[] = [];
    for (const inv of itemsOf(unwrap(await (await api.get('billing/invoices?limit=100', { headers: h })).json())).filter((i) => i.status !== 'cancelled')) {
      const d = unwrap(await (await api.get(`billing/invoices/${inv.id}`, { headers: h })).json());
      const sum = ((d.lines ?? []) as any[]).reduce((s, l) => s + num(l.totalPrice ?? l.total ?? l.amount), 0);
      if ((d.lines ?? []).length && Math.abs(sum - num(d.subtotalAmount)) > 0.011) bad.push(`${d.invoiceNumber}: subtotal ${d.subtotalAmount} vs Σ ${sum.toFixed(2)}`);
    }
    expect(bad).toEqual([]);
  });

  test('[SYS-CUR-001] a shop reads each order in its own currency: a lira order without dollars or a rate, a dollar order without SYP (D-160) @blocking @P0', async () => {
    note('S: D-160, D-169 (before: owner 15 Nov A-03, USD only for clients)', 'no leak in the shop answers; every address answers');
    const api = await newApi();
    const t = await login(api, 'CLIENTADMIN');
    if (!t) blocked('QA_CLIENTADMIN_* not set');
    const leaks: string[] = [];
    for (const p of ['client/oms/orders?limit=50', 'client/oms/cod-report', 'client/billing/summary', 'client/billing/invoices']) {
      const r = await api.get(p, { headers: auth(t!) });
      // An address that does not answer was skipped before, so three of the four were never checked.
      if (r.status() >= 400) leaks.push(`${p}: answered ${r.status()}, so it was not checked`);
      else leaks.push(...currencyLeaks(unwrap(await r.json())).map((x) => `${p} ${x}`));
    }
    expect(leaks.slice(0, 20), 'what a shop must not read').toEqual([]);
  });

  test('[SYS-ORD-001] OMS orders: recipient COD never includes the shipping fee when payer = sender @blocking @P0', async () => {
    note('S: owner 15 Nov A-22', 'for payer=sender: codAmount ≤ subtotal − shippingFee (+0.01); recipient pays only the product COD', ['A-22']);
    const { api, h } = await admin();
    const rows = itemsOf(unwrap(await (await api.get('orders/oms?limit=100', { headers: h })).json()));
    const bad = rows.filter((o) => (o.shippingPayer ?? 'sender') !== 'receiver' && o.shippingFee != null && o.subtotal != null && o.codAmount != null
      && num(o.codAmount) > num(o.subtotal) - num(o.shippingFee) + 0.011)
      .map((o) => `${o.orderNumber ?? o.id}: cod ${o.codAmount} > subtotal ${o.subtotal} − shipping ${o.shippingFee}`);
    expect(bad).toEqual([]);
  });

  test('[SYS-PRF-001] per-order profit = client billed − carrier cost (USD); internal view exists @nonblocking @P1', async () => {
    note('S: owner 15 Nov A-31/A-32', 'billing exposes carrier cost + client charge per OMS order; BLOCKED until feature confirmed', ['A-31', 'A-32']);
    const { api, h } = await admin();
    const r = await api.get('billing/invoices?limit=1', { headers: h });
    const first = itemsOf(unwrap(await r.json()))[0];
    if (!first) blocked('no invoice available');
    const d = unwrap(await (await api.get(`billing/invoices/${first.id}`, { headers: h })).json());
    const line = ((d.lines ?? []) as any[]).find((l) => l.carrierCost != null || l.carrier_cost != null);
    expect(line, 'no carrier-cost field on invoice order lines → profit view missing (A-31)').toBeTruthy();
  });
});
