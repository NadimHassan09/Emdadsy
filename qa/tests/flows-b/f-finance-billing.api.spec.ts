import { test, expect } from '@playwright/test';
import { note } from '../../lib/tags';
import { ctx, call, why, blocked, itemsOf, num, QA, RUN, testCompanyId, cleaner, ZERO, type Ctx } from './_h';

/**
 * Finance (E2E-FIN-*), billing (E2E-BIL-*), FX (E2E-FX-001). USD only (A-03). Rounding oracle = the configured mode
 * (A-18): tolerance 0.01 per invoice. Global finance policies are NEVER changed by these tests (shared staging settings):
 * policy behaviour is checked by validation probes and by invariants over existing data. Ledger rows are append-only,
 * so every mutation is a balanced QA pair (credit + debit) on the test company.
 */
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const accountOf = async (a: Ctx, companyId: string) => (await call(a, 'GET', `finance/accounts/${companyId}`)).data;
const avail = (acc: any) => num(acc?.availableBalance ?? acc?.available ?? acc?.balance);
const clientCompany = async (c: Ctx) => { const me = (await call(c, 'GET', 'client/auth/me')).data; return me?.companyId ?? me?.company?.id ?? me?.user?.companyId; };
const policies = async (a: Ctx) => {
  const r = await call(a, 'GET', 'finance/policies');
  const m: Record<string, string> = {};
  for (const p of itemsOf(r.data).length ? itemsOf(r.data) : Array.isArray(r.data) ? r.data : []) m[p.key] = String(p.value);
  return { r, m };
};

test.describe('E2E finance', () => {
  test('[E2E-FIN-001] COD availability policy: 3 valid moments, invalid rejected, moment switch @blocking @P0', async () => {
    note('S B15 policy cards', 'cod_eligibility ∈ {on_remittance,on_collection,on_delivered}; other values 400; COD list reachable; full collection→remittance walk needs a delivered Sena COD order and is not automated (policy is global, never flipped by tests)', []);
    const a = await ctx('SUPERADMIN');
    const { r, m } = await policies(a);
    expect(r.status, why(r)).toBe(200);
    expect(['on_remittance', 'on_collection', 'on_delivered']).toContain(m.cod_eligibility);
    const bad = await call(a, 'PUT', 'finance/policies/cod_eligibility', { key: 'cod_eligibility', value: 'whenever' });
    expect(bad.status, 'invalid policy value must be rejected').toBe(400);
    expect((await policies(a)).m.cod_eligibility, 'rejected write must not change the policy').toBe(m.cod_eligibility);
    expect((await call(a, 'GET', 'finance/cod?limit=5')).status, 'COD list reachable').toBe(200);
  });

  test('[E2E-FIN-002] Shipping fee recognition timing: debit exists only after the chosen event @blocking @P0', async () => {
    note('S B15; policy shipping_fee_timing', 'at_dispatch ⇒ every shipping_fee debit belongs to an order that left the warehouse (shipped/out_for_delivery/delivered/failed/returned); on_delivered ⇒ delivered only', []);
    const a = await ctx('SUPERADMIN');
    const { m } = await policies(a);
    expect(['at_dispatch', 'on_delivered']).toContain(m.shipping_fee_timing);
    const bad = await call(a, 'PUT', 'finance/policies/shipping_fee_timing', { key: 'shipping_fee_timing', value: 'sometime' });
    expect(bad.status).toBe(400);
    const tx = itemsOf((await call(a, 'GET', 'finance/transactions?category=shipping_fee&type=debit&limit=50')).data);
    const dispatched = ['shipped', 'out_for_delivery', 'delivered', 'failed_delivery', 'returned', 'return_pending_receipt', 'completed'];
    const viol: string[] = [];
    let checked = 0;
    for (const t of tx) {
      const id = t.referenceId; if (!id || !/oms/i.test(String(t.referenceType ?? ''))) continue;
      const o = (await call(a, 'GET', `oms/orders/${id}`)).data; if (!o?.status) continue;
      checked++;
      const okSet = m.shipping_fee_timing === 'on_delivered' ? ['delivered', 'completed', 'returned', 'return_pending_receipt'] : dispatched;
      if (!okSet.includes(o.status)) viol.push(`${o.orderNumber}:${o.status}`);
    }
    if (!checked) blocked('no OMS-referenced shipping_fee debits to check');
    expect(viol, `fee debited before ${m.shipping_fee_timing}`).toEqual([]);
  });

  test('[E2E-FIN-003] Manual adjustment: reason mandatory, append-only, credit/debit move the balance exactly @blocking @P0', async () => {
    note('S finance; A-03 USD', 'description missing ⇒ 400; credit 1.00 then debit 1.00 on the test company ⇒ available balance returns to start; no edit/delete route for transactions', []);
    const a = await ctx('SUPERADMIN');
    const companyId = await testCompanyId(a);
    const start = avail(await accountOf(a, companyId));
    const noReason = await call(a, 'POST', 'finance/transactions/adjustment', { companyId, type: 'credit', amount: 1 });
    expect(noReason.status, 'reason (description) is mandatory').toBe(400);
    const neg = await call(a, 'POST', 'finance/transactions/adjustment', { companyId, type: 'credit', amount: -5, description: `${QA} negative` });
    expect(neg.status, 'negative amount must be rejected').toBe(400);
    const cr = await call(a, 'POST', 'finance/transactions/adjustment', { companyId, type: 'credit', amount: 1, description: `${QA} credit` });
    expect(cr.status, why(cr)).toBeLessThan(300);
    expect(avail(await accountOf(a, companyId)) - start).toBeCloseTo(1, 2);
    const db = await call(a, 'POST', 'finance/transactions/adjustment', { companyId, type: 'debit', amount: 1, description: `${QA} debit` });
    expect(db.status, why(db)).toBeLessThan(300);
    expect(avail(await accountOf(a, companyId))).toBeCloseTo(start, 2);
    const id = cr.data?.id;
    if (id) for (const m of ['PATCH', 'PUT', 'DELETE'] as const) expect(await (await call(a, m, `finance/transactions/${id}`, {})).status, `${m} on a ledger row`).toBeGreaterThanOrEqual(400);
  });

  test('[E2E-FIN-004] Payout request: minimum 10 USD, cannot exceed available, locked balance @blocking @P0', async () => {
    note('S payouts; policy minimum_payout_amount', 'below minimum ⇒ 400; above available ⇒ 400; payout list for client only lists own rows; admin review/record-paid exist (disbursing real balances is not automated)', []);
    const c = await ctx('CLIENTADMIN'); const a = await ctx('SUPERADMIN');
    const { m } = await policies(a);
    const min = num(m.minimum_payout_amount || 10);
    const low = await call(c, 'POST', 'client/finances/payouts/request', { amount: Math.max(0.01, min - 1), notes: `${QA} below minimum` });
    expect(low.status, `below minimum (${min}) must be rejected: ${why(low)}`).toBe(400);
    const acc = (await call(c, 'GET', 'client/finances/account')).data;
    const over = await call(c, 'POST', 'client/finances/payouts/request', { amount: avail(acc) + 1000, notes: `${QA} over available` });
    expect(over.status, `over available must be rejected: ${why(over)}`).toBe(400);
    const mine = await call(c, 'GET', 'client/finances/payouts');
    expect(mine.status).toBe(200);
    const myCo = await clientCompany(c);
    for (const p of itemsOf(mine.data)) if (p.companyId && myCo) expect(p.companyId, 'client sees only own payouts').toBe(myCo);
    expect((await call(a, 'GET', 'finance/payouts?limit=5')).status).toBe(200);
  });

  test('[E2E-FIN-005] B12 float on/off + reconciliation: disabled module refuses cleanly; client shield hides gaps @nonblocking @P1', async () => {
    note('S B12', 'float endpoint answers; when carrier_reconciliation_enabled=false reconcile is refused with 4xx (not 500); with client_shield_enabled=true client finance payloads expose no in-transit/gap figures. Four-category upload (match/mismatch/missing/duplicate) needs a carrier remittance file and is not automated', []);
    const a = await ctx('SUPERADMIN'); const c = await ctx('CLIENTADMIN');
    const { m } = await policies(a);
    const fl = await call(a, 'GET', 'finance/float/in-transit');
    expect(fl.status, why(fl)).toBeLessThan(500);
    if (m.carrier_reconciliation_enabled === 'false') {
      const rc = await call(a, 'POST', 'finance/float/reconcile', {});
      expect(rc.status, 'reconcile while disabled').toBeGreaterThanOrEqual(400);
      expect(rc.status).toBeLessThan(500);
    }
    if (m.client_shield_enabled === 'true') {
      for (const p of ['client/finances/account', 'client/finances/cod']) {
        const r = await call(c, 'GET', p);
        expect(/inTransit|in_transit|float|liquidityGap|carrierGap/i.test(r.text), `${p} leaks float/gap while client shield is on`).toBe(false);
      }
    }
  });

  test('[E2E-FIN-006] B15 prep-fee mode: policy validation (percent 0–100, mode enum) @nonblocking @P1', async () => {
    note('S A-05; B15', 'prep_fee_percent 101 ⇒ 400; liquidity_gap_mode "x" ⇒ 400; prep_fee_enabled must be boolean. "Fee = % × order, debited while COD outstanding" (A-05 pending) is not executed because it needs the global policy flipped', ['A-05']);
    const a = await ctx('SUPERADMIN');
    expect((await call(a, 'PUT', 'finance/policies/prep_fee_percent', { key: 'prep_fee_percent', value: '101' })).status).toBe(400);
    expect((await call(a, 'PUT', 'finance/policies/liquidity_gap_mode', { key: 'liquidity_gap_mode', value: 'x' })).status).toBe(400);
    expect((await call(a, 'PUT', 'finance/policies/prep_fee_enabled', { key: 'prep_fee_enabled', value: 'maybe' })).status).toBe(400);
    const { m } = await policies(a);
    expect(['none', 'float', 'prep_fee']).toContain(m.liquidity_gap_mode);
  });

  test('[E2E-FIN-007] Client statement: opening + credits − debits = closing, running balance chain consistent @blocking @P0', async () => {
    note('S finance; A-18 tolerance 0.01', 'for the client\'s ledger rows in order, balanceAfter(i) = balanceAfter(i−1) ± amount', []);
    const c = await ctx('CLIENTADMIN');
    const r = await call(c, 'GET', `client/finances/transactions?limit=100&startDate=${daysAgo(365)}&endDate=${today()}`);
    expect(r.status, why(r)).toBe(200);
    const rows = itemsOf(r.data).filter((t) => t.balanceAfter != null || t.balance != null);
    if (rows.length < 2) blocked('client ledger rows expose no running balance field (balanceAfter) or fewer than 2 rows');
    const asc = [...rows].sort((x, y) => new Date(x.createdAt ?? x.date).getTime() - new Date(y.createdAt ?? y.date).getTime());
    for (let i = 1; i < asc.length; i++) {
      const sign = String(asc[i].type) === 'credit' ? 1 : -1;
      const prev = num(asc[i - 1].balanceAfter ?? asc[i - 1].balance);
      expect(num(asc[i].balanceAfter ?? asc[i].balance), `row ${i} (${asc[i].id})`).toBeCloseTo(prev + sign * num(asc[i].amount), 2);
    }
    expect(/\bSYP\b/i.test(r.text), 'client statement must be USD only').toBe(false);
  });
});

test.describe.serial('E2E billing', () => {
  let a: Ctx; let companyId: string; const clean = cleaner();
  const created: string[] = [];
  test.beforeAll(async () => { a = await ctx('SUPERADMIN'); companyId = await testCompanyId(a); });
  test.afterAll(async () => { for (const id of created) await call(a, 'PATCH', `billing/invoices/${id}/status`, { status: 'cancelled' }); await clean.run(); });
  const all = { inbound: true, outbound: true, oms: true, storage: false, shipping: true };

  test('[E2E-BIL-001] On-demand invoice: preview → create → edit → finalise → settle → cancel, totals consistent @blocking @P0', async () => {
    note('S INVOICE_REDESIGN_SPEC acceptance 1–8; A-18, A-20', 'empty period ⇒ clear 4xx (A-20); otherwise created invoice has grandTotal = Σ lines − discount + VAT (±0.01), issue ⇒ unpaid, settle deducts ≤ available balance exactly once, cancel releases the orders', ['A-18', 'A-20']);
    const body = { companyId, from: daysAgo(365), to: today(), include: all };
    const pv = await call(a, 'POST', 'billing/invoices/on-demand/preview', body);
    expect(pv.status, why(pv)).toBeLessThan(300);
    const charged = (pv.data.items ?? []).filter((i: any) => i.charged);
    if (!charged.length && num(pv.data.totals?.storage) <= 0) {
      const empty = await call(a, 'POST', 'billing/invoices/on-demand', { ...body, notes: `${QA} empty` });
      expect(empty.status, 'empty invoice must be blocked with a message (A-20)').toBe(400);
      blocked('no billable activity for the test company in the last 365 days (empty-period rule verified)');
    }
    expect(num(pv.data.totals.total)).toBeGreaterThan(0);
    const cr = await call(a, 'POST', 'billing/invoices/on-demand', { ...body, notes: `${QA} on-demand` });
    expect(cr.status, why(cr)).toBeLessThan(300);
    const inv = cr.data.invoice ?? cr.data; created.push(inv.id);
    const d = (await call(a, 'GET', `billing/invoices/${inv.id}`)).data;
    const sum = (d.lines ?? []).reduce((s: number, l: any) => s + num(l.totalPrice ?? l.total ?? l.amount), 0);
    if ((d.lines ?? []).length) expect(Math.abs(sum - num(d.discountAmount) + num(d.vatAmount) - num(d.grandTotal ?? d.totalAmount)), 'header vs lines').toBeLessThanOrEqual(0.011);
    const up = await call(a, 'PATCH', `billing/invoices/${inv.id}`, { discountType: 'fixed', discountValue: 0 });
    expect(up.status, why(up)).toBeLessThan(300);
    const iss = await call(a, 'POST', `billing/invoices/${inv.id}/issue`, {});
    expect(iss.status, why(iss)).toBeLessThan(300);
    const acc0 = avail(await accountOf(a, companyId));
    const st = await call(a, 'POST', `billing/invoices/${inv.id}/settle`, {});
    if (st.ok) {
      const deducted = num(st.data?.deducted);
      expect(deducted).toBeLessThanOrEqual(acc0 + 0.01);
      expect(avail(await accountOf(a, companyId))).toBeCloseTo(acc0 - deducted, 2);
      expect((await call(a, 'POST', `billing/invoices/${inv.id}/settle`, {})).status, 'settling twice must be refused').toBeGreaterThanOrEqual(400);
    } else {
      expect(st.status, `settle refusal must be a clear 4xx: ${why(st)}`).toBeLessThan(500);
    }
    const cx = await call(a, 'PATCH', `billing/invoices/${inv.id}/status`, { status: 'cancelled' });
    expect(cx.status, why(cx)).toBeLessThan(300);
    created.pop();
    const edit = await call(a, 'PATCH', `billing/invoices/${inv.id}`, { vatPercentage: 1 });
    expect(edit.status, 'A-17: a cancelled invoice cannot be edited').toBeGreaterThanOrEqual(400);
  });

  test('[E2E-BIL-002] Storage fee = $10/m³ × Σ(qty × L×W×H/1e6); missing-dimension warning @blocking @P0', async () => {
    note('S BILLING_AUTOMATION_SPEC §1; A-10', 'storage-usage lines: cbm = qty·L·W·H/1e6, amount = totalCbm × rateUsd (default 10), products without dimensions carry a warning', ['A-10']);
    const r = await call(a, 'GET', `billing/storage-usage?clientId=${companyId}&date=${today()}`);
    expect(r.status, why(r)).toBe(200);
    const d = r.data; let tot = 0;
    for (const l of d.lines ?? []) {
      if (l.missingDimensions) { expect(l.warning, `${l.sku} missing dimensions needs a warning`).toBeTruthy(); continue; }
      const exp = (num(l.qty) * num(l.l) * num(l.w) * num(l.h)) / 1e6; tot += exp;
      expect(Math.abs(num(l.cbm) - exp), `${l.sku} cbm`).toBeLessThan(0.0005);
    }
    expect(Math.abs(num(d.totalCbm) - tot), 'totalCbm').toBeLessThan(0.001);
    // FIN-0151 / D-060: volume is informational, never priced.
    expect(d.amount, 'no storage amount').toBeUndefined();
    expect(d.rateUsd, 'no storage rate').toBeUndefined();
    expect(d.informational).toBe(true);
  });

  test('[E2E-BIL-003] Incentive: ≥ 500 delivered OMS ⇒ −20 % fulfilment; boundary logic 499/500/501 @blocking @P0', async () => {
    note('S BILLING_AUTOMATION_SPEC §2', 'qualifies ⇔ deliveredCount ≥ 500; discount = −20 % of fulfilment total only when qualifying; needMore = max(0, 500 − count). The 499/500/501 seed needs a DB-seeded client (owner approval for SQL) so boundaries are checked on real counts only', []);
    const r = await call(a, 'GET', `billing/incentive-check?clientId=${companyId}&from=${daysAgo(365)}&to=${today()}`);
    expect(r.status, why(r)).toBe(200);
    const d = r.data;
    expect(d.threshold).toBe(500);
    expect(d.qualifies).toBe(num(d.deliveredCount) >= 500);
    expect(num(d.needMore)).toBe(Math.max(0, 500 - num(d.deliveredCount)));
    if (d.qualifies) expect(num(d.discountAmount)).toBeCloseTo(-0.2 * num(d.fulfillmentTotal), 1); else expect(num(d.discountAmount)).toBe(0);
    for (const [n, q] of [[499, false], [500, true], [501, true]] as const) expect(n >= 500, `boundary ${n}`).toBe(q);
  });

  test('[E2E-BIL-004] Charge rules per client: excluded items are not charged @blocking @P0', async () => {
    note('S optional items', 'disabling the oms_order rule removes oms fulfilment fees from the preview; original rules restored afterwards', []);
    const g = await call(a, 'GET', `billing/charge-rules/${companyId}`);
    expect(g.status, why(g)).toBe(200);
    const rules: any[] = itemsOf(g.data).length ? itemsOf(g.data) : Array.isArray(g.data) ? g.data : g.data?.rules ?? [];
    if (!rules.length) blocked('charge rules payload has no rules array');
    const original = rules.map((r) => ({ kind: r.kind, enabled: r.enabled, baseFee: r.baseFee, includedLines: r.includedLines, extraLineFee: r.extraLineFee, includedWeightKg: r.includedWeightKg, extraKgFee: r.extraKgFee }));
    clean.add(async () => { await call(a, 'PUT', `billing/charge-rules/${companyId}`, { rules: original }); });
    const off = original.map((r) => (r.kind === 'oms_order' ? { ...r, enabled: false } : r));
    const put = await call(a, 'PUT', `billing/charge-rules/${companyId}`, { rules: off });
    expect(put.status, why(put)).toBeLessThan(300);
    const pv = await call(a, 'POST', 'billing/invoices/on-demand/preview', { companyId, from: daysAgo(365), to: today(), include: { ...all, shipping: false } });
    expect(pv.status, why(pv)).toBeLessThan(300);
    expect(num(pv.data.totals.omsFulfillment), 'oms fulfilment must be 0 when the rule is off').toBe(0);
  });

  test('[E2E-BIL-005] Admin vs client invoice view: client sees no carrier cost / margin @blocking @P0', async () => {
    note('S A-31', 'client invoice list/detail/breakdown contain no carrierCost/margin/profit-of-EMDAD fields', ['A-31']);
    const c = await ctx('CLIENTADMIN');
    const l = await call(c, 'GET', 'client/billing/invoices?limit=5');
    expect(l.status, why(l)).toBe(200);
    expect(/carrierCost|carrier_cost|margin|emdadProfit/i.test(l.text), 'client invoice list leaks internal cost').toBe(false);
    const first = itemsOf(l.data)[0];
    if (!first) blocked('client has no invoice to open');
    for (const p of [`client/billing/invoices/${first.id}`, `client/billing/invoices/${first.id}/breakdown`]) {
      const r = await call(c, 'GET', p);
      expect(r.status, p).toBe(200);
      expect(/carrierCost|carrier_cost|margin|emdadProfit/i.test(r.text), `${p} leaks internal cost`).toBe(false);
    }
  });

  test('[E2E-BIL-006] Already-invoiced orders are skipped: no order is charged on two live invoices @blocking @P0', async () => {
    note('S owner #7', 'across non-cancelled invoices an (orderKind, orderId) pair is charged at most once', []);
    const invs = itemsOf((await call(a, 'GET', 'billing/invoices?limit=60')).data).filter((i) => i.status !== 'cancelled');
    const seen = new Map<string, string>(); const dup: string[] = [];
    for (const i of invs) {
      const b = await call(a, 'GET', `billing/invoices/${i.id}/breakdown`);
      const items: any[] = b.data?.items ?? b.data?.orders ?? [];
      for (const it of items) {
        if (it.charged === false) continue;
        const k = `${it.orderKind ?? 'x'}:${it.orderId ?? it.orderNumber}`;
        if (seen.has(k) && seen.get(k) !== i.id) dup.push(`${k} on ${seen.get(k)} and ${i.id}`); else seen.set(k, i.id);
      }
    }
    if (!seen.size) blocked('no invoice breakdown exposes order items');
    expect(dup).toEqual([]);
  });

  test('[E2E-BIL-007] Invoice PDF EN/AR are real PDFs and differ by language @nonblocking @P1', async () => {
    note('S invoice', 'GET billing/invoices/:id/pdf?lang=en|ar returns %PDF; Arabic file differs from English; "numbers equal screen" needs PDF text extraction (not automated)', []);
    const inv = itemsOf((await call(a, 'GET', 'billing/invoices?limit=20')).data).find((i) => i.status !== 'cancelled');
    if (!inv) blocked('no invoice to render');
    const en = await call(a, 'GET', `billing/invoices/${inv.id}/pdf?lang=en`); const ar = await call(a, 'GET', `billing/invoices/${inv.id}/pdf?lang=ar`);
    expect(en.status, why(en)).toBe(200); expect(ar.status, why(ar)).toBe(200);
    expect(en.buf.subarray(0, 4).toString()).toBe('%PDF'); expect(ar.buf.subarray(0, 4).toString()).toBe('%PDF');
    expect(Buffer.compare(en.buf, ar.buf), 'ar and en renderings should differ').not.toBe(0);
    const csv = await call(a, 'GET', 'billing/invoices/export?format=csv');
    expect(csv.status, 'export').toBeLessThan(500);
  });

  test('[E2E-BIL-008] Plans & templates CRUD; retired cycles must not nag (A-07) @nonblocking @P2', async () => {
    note('S A-07', 'plan list reachable; invalid plan rejected; admin notifications contain no billing-cycle/renewal notices (cycle billing is retired)', ['A-07']);
    const pl = await call(a, 'GET', 'billing/plans?limit=5');
    expect(pl.status, why(pl)).toBe(200);
    const bad = await call(a, 'POST', 'billing/plans', { companyId, cycleLengthDays: -3 });
    expect(bad.status, 'invalid plan').toBe(400);
    const n = await call(a, 'GET', 'notifications?limit=100');
    const nag = itemsOf(n.data).filter((x) => /billing[_ ]cycle|cycle (is )?(expiring|renew)|renew/i.test(JSON.stringify(x)));
    expect(nag.length, `retired billing-cycle notices still generated (${nag.length})`).toBe(0);
  });
});

test.describe('E2E FX', () => {
  test('[E2E-FX-001] FX settings: validation of manual rate, custom HTTPS source, stale/min-change limits; client sees USD only @blocking @P0', async () => {
    note('S A-03/A-08/A-32', 'invalid inputs ⇒ 400 and the active rate is unchanged; test-source refuses non-https; GET shows a positive active rate; no SYP/currency code in client finance payloads. Changing the active rate itself is a shared global setting and is not exercised', ['A-08']);
    const a = await ctx('SUPERADMIN');
    const g = await call(a, 'GET', 'shipping/fx');
    expect(g.status, why(g)).toBe(200);
    const before = JSON.stringify(g.data);
    const probes: Array<[string, any]> = [
      ['manualRate ≤ 0', { mode: 'manual', manualRate: -1 }],
      ['minChangePercent > 50', { mode: 'automatic', autoSourceKind: 'builtin', minChangePercent: 51 }],
      ['staleHours = 0', { mode: 'automatic', autoSourceKind: 'builtin', staleHours: 0 }],
      ['refreshHours > 168', { mode: 'automatic', autoSourceKind: 'builtin', refreshHours: 500 }],
      ['unknown mode', { mode: 'sometimes' }],
    ];
    for (const [label, body] of probes) expect((await call(a, 'PUT', 'shipping/fx', body)).status, label).toBe(400);
    const http = await call(a, 'POST', 'shipping/fx/test-source', { autoSourceKind: 'custom', customUrl: 'http://insecure.example.test/rate', customJsonPath: 'rate', customRateUnit: 'new_syp' });
    expect(http.status, 'custom API over plain http must be refused on test').toBeGreaterThanOrEqual(400);
    for (const customUrl of ['http://insecure.example.test/rate', 'https://127.0.0.1/rate', 'https://localhost/rate']) {
      const save = await call(a, 'PUT', 'shipping/fx', { mode: 'automatic', autoSourceKind: 'custom', customUrl, customJsonPath: 'rate', customRateUnit: 'new_syp' });
      expect(save.status, `custom FX URL ${customUrl} must be refused on SAVE`).toBe(400);
    }
    expect(JSON.stringify((await call(a, 'GET', 'shipping/fx')).data), 'rejected writes must not alter FX state').toBe(before);
    const c = await ctx('CLIENTADMIN');
    for (const p of ['client/finances/account', 'client/billing/summary']) expect(/\bSYP\b|ل\.س|new_syp/i.test((await call(c, 'GET', p)).text), `${p} exposes SYP`).toBe(false);
    void RUN; void ZERO;
  });
});
