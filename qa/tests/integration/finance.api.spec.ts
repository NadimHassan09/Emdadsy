import { test, expect } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { as, list, unwrap, num, hasSql, sql, noFixture, qaCompany } from './_helpers';

/**
 * 03 §2.4 Finance, billing, FX. Oracles: USD-only money (A-03); recipient pays only COD (A-22); EMDAD pays carrier and bills the client
 * from its own price list (profit = billed − carrier cost); staging amounts are fake. Mutating flows need the QA fixture factory.
 */
const INTERNAL_KEYS = /"(carrier_?cost\w*|margin\w*|profit\w*|internal_?notes?|cost_?price)"\s*:/i;

test.describe('IT-FIN finance', () => {
  test('[IT-FIN-001] COD end-to-end under each of the 3 policies; exact amounts at exact moments (SQL on financial_transactions) @blocking @P0', async () => {
    note('S: owner A-22 (recipient pays only COD)', 'per policy: collect/remit/settle create the documented rows with exact USD amounts', ['A-22', 'A-FIXTURE']);
    await as('ACCOUNTANT');
    noFixture('delivered COD order per policy + SQL role');
  });
  test('[IT-FIN-002] concurrency: confirm remittance ×10 parallel → exactly one credit @blocking @P0', async () => {
    note('S: ledger idempotency', 'one financial_transactions credit; 9 calls get 409/same result', ['A-FIXTURE']);
    await as('ACCOUNTANT');
    noFixture('collected COD record');
  });
  test('[IT-FIN-003] ledger idempotency (appendIfAbsent) with same key from two code paths → one row @blocking @P0', async () => {
    note('S: ledger idempotency', 'same idempotency_key from UI and webhook path creates one row', ['A-FIXTURE']);
    await as('ACCOUNTANT');
    noFixture('two triggers for the same event');
  });
  test('[IT-FIN-004] append-only: app role cannot UPDATE/DELETE financial_transactions (privilege or trigger) @blocking @P0', async () => {
    note('S: IT-FIN-004', 'app role lacks UPDATE/DELETE privilege OR a blocking trigger exists on the table', ['A-RLS-ROLE']);
    if (!hasSql()) blocked('QA_DATABASE_URL not set (connect as the app role)');
    const priv = sql(`select has_table_privilege(current_user,'financial_transactions','UPDATE'), has_table_privilege(current_user,'financial_transactions','DELETE')`)[0];
    const trg = Number(sql(`select count(*) from pg_trigger where tgrelid='financial_transactions'::regclass and not tgisinternal`)[0][0]);
    expect(priv.every((p) => p === 'f') || trg > 0, `app role can UPDATE=${priv[0]} DELETE=${priv[1]} and no trigger (${trg}) guards financial_transactions`).toBe(true);
  });
  test('[IT-FIN-005] payout life cycle + minimum + locked balance @blocking @P1', async () => {
    note('S: 03 §2.4', 'request < minimum refused; request locks balance; paid releases lock; never negative', ['A-FIXTURE']);
    const s = await as('ACCOUNTANT');
    const r = await s.api.get('finance/payouts', { headers: s.h });
    expect(r.status()).toBeLessThan(500);
    noFixture('client with balance for a payout request (mutation)');
  });
  test('[IT-FIN-006] B12: API transaction amounts equal SQL numerics (no float drift) @blocking @P0', async () => {
    note('S: B12', 'for the 100 latest transactions: |API amount − SQL amount| = 0 at 4 dp (reconciliation upload of a 500-line statement needs a fixture)', ['A-FIXTURE']);
    if (!hasSql()) blocked('QA_DATABASE_URL not set');
    const s = await as('ACCOUNTANT');
    const tx = (await list(s.api, s.h, 'finance/transactions?limit=100')).filter((t) => t.id && t.amount != null);
    if (!tx.length) blocked('no transactions on staging');
    const ids = tx.map((t) => `'${String(t.id).replace(/[^0-9a-f-]/gi, '')}'`).join(',');
    const db = new Map(sql(`select id, amount::numeric(15,4) from financial_transactions where id in (${ids})`).map(([i, a]) => [i, Number(a)]));
    const bad = tx.filter((t) => db.has(t.id) && Math.abs(num(t.amount) - db.get(t.id)!) > 0.00005).map((t) => `${t.id}: api ${t.amount} sql ${db.get(t.id)}`);
    expect(bad).toEqual([]);
  });
  test('[IT-FIN-007] B15 prep-fee debit/credit symmetry on cancel/return @blocking @P1', async () => {
    note('S: B15', 'cancel/return posts an equal and opposite fee transaction', ['A-FIXTURE']);
    await as('ACCOUNTANT');
    noFixture('order with prep fee then cancel/return');
  });
  test('[IT-FIN-008] client shield: client finance endpoints expose no internal cost/margin/gap fields @blocking @P0', async () => {
    note('S: A-31/A-32 (profit view internal only)', 'no carrierCost/margin/profit/internalNotes keys in client finance responses', ['A-31', 'A-32', 'A-SHIELD']);
    const c = await as('CLIENTADMIN');
    const leaks: string[] = [];
    for (const p of ['client/finances/summary', 'client/finances/account', 'client/finances/transactions?limit=50', 'client/finances/payouts', 'client/finances/cod']) {
      const r = await c.api.get(p, { headers: c.h });
      if (r.status() < 400 && INTERNAL_KEYS.test(await r.text())) leaks.push(p);
    }
    expect(leaks).toEqual([]);
  });
});

test.describe('IT-BIL billing', () => {
  test('[IT-BIL-001] on-demand invoice for 8 inbound + 2 OMS (INV-2026-00026 pattern) totals equal manual calculation @blocking @P0', async () => {
    note('S: invoice redesign spec; EMDAD bills by its own price list', 'grand total = Σ(lines) − discount + VAT within 0.01 USD', ['A-18', 'A-FIXTURE']);
    await as('ACCOUNTANT');
    noFixture('QA company with 8 inbound + 2 OMS orders in a period (preview then create)');
  });
  test('[IT-BIL-002] edit-cell endpoints (shipping fee, carrier cost, fulfillment cost) write through; audit event oms.carrier_cost_adjusted @blocking @P0', async () => {
    note('S: IT-BIL-002', 'edit persists to order + finance; audit row written', ['A-FIXTURE']);
    await as('ACCOUNTANT');
    noFixture('invoiced QA OMS order');
  });
  test('[IT-BIL-003] GET /billing/storage-usage: CBM math for dimensions null/zero/normal @blocking @P1', async () => {
    note('S: BILLING_AUTOMATION_SPEC §1', 'responds 200 for QA company with finite non-negative numbers (exact CBM needs seeded products)', ['A-FIXTURE']);
    const s = await as('SUPERADMIN');
    const id = await qaCompany(s.api, s.h);
    const r = await s.api.get(`billing/storage-usage?clientId=${id}`, { headers: s.h });
    expect(r.status()).toBe(200);
    // numeric JSON values only (a text regex also matched UUID/date fragments such as "-4")
    const nums: number[] = []; const walk = (v: any) => { if (typeof v === 'number') nums.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
    walk(unwrap(await r.json()));
    expect(nums.every((n) => Number.isFinite(n) && n >= 0), 'negative/NaN in storage usage').toBe(true);
    noFixture('products with null/0/normal dimensions to verify exact CBM');
  });
  test('[IT-BIL-004] GET /billing/incentive-check at 499/500/501 delivered orders → qualifies flag @blocking @P1', async () => {
    note('S: BILLING_AUTOMATION_SPEC §2', '499 → false, 500 → true, 501 → true (threshold per spec)', ['A-FIXTURE']);
    const s = await as('SUPERADMIN');
    const id = await qaCompany(s.api, s.h);
    const r = await s.api.get(`billing/incentive-check?clientId=${id}&from=2026-01-01&to=2026-01-31`, { headers: s.h });
    expect(r.status()).toBe(200);
    expect(JSON.stringify(unwrap(await r.json()))).toMatch(/qualif|eligible/i);
    noFixture('helper to seed 499/500/501 delivered QA orders');
  });
  test('[IT-BIL-005] invoice life cycle draft→unpaid→paid, settle from balance, cancel returns deduction, post-finalise edit logged @blocking @P0', async () => {
    note('S: 03 §2.4', 'status transitions legal; balance deduction exactly once; cancel restores', ['A-FIXTURE']);
    await as('ACCOUNTANT');
    noFixture('QA invoice + funded QA balance');
  });
  test('[IT-BIL-006] client billing endpoints never contain carrierCost, margin, internal notes @blocking @P0', async () => {
    note('S: A-31/A-32', 'deny-list scan of client invoice list + detail finds nothing', ['A-31', 'A-32']);
    const c = await as('CLIENTADMIN');
    const rows = await list(c.api, c.h, 'client/billing/invoices?limit=20');
    const bodies = [JSON.stringify(rows)];
    for (const r of rows.slice(0, 5)) bodies.push(await (await c.api.get(`client/billing/invoices/${r.id}`, { headers: c.h })).text());
    if (!rows.length) blocked('client A has no invoices to scan');
    expect(bodies.filter((b) => INTERNAL_KEYS.test(b)).length, 'responses with internal cost/margin fields').toBe(0);
  });
  test('[IT-BIL-007] legacy billing cycle disabled after cutover: no new cycle invoices @blocking @P1', async () => {
    note('C: billing-cycle-processor (financial_policies.cutover_active)', 'cutover_active=true ⇒ no invoice_source=cycle created after the policy row was last updated', ['A-CUTOVER']);
    if (!hasSql()) blocked('QA_DATABASE_URL not set');
    const pol = sql(`select value, updated_at from financial_policies where key='cutover_active'`)[0];
    if (!pol || pol[0] !== 'true') blocked('cutover_active policy is not true on staging');
    const n = Number(sql(`select count(*) from invoices where invoice_source='cycle' and created_at > '${pol[1]}'`)[0][0]);
    expect(n, 'cycle invoices created after cutover').toBe(0);
  });
});

test.describe('IT-FX fx & display currency', () => {
  test('[IT-FX-001] FX settings sane; custom source cannot be pointed at internal addresses (SSRF blocklist) @blocking @P0', async () => {
    note('S: IT-FX-001', 'GET fx is readable; test-source with 169.254.169.254 / 127.0.0.1 is refused (4xx or ok:false), never a successful rate', ['A-FX']);
    const s = await as('SUPERADMIN');
    expect((await s.api.get('shipping/fx', { headers: s.h })).status()).toBe(200);
    const bad: string[] = [];
    for (const url of ['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1:3001/api/ops/health/live', 'http://localhost/']) {
      const r = await s.api.post('shipping/fx/test-source', { headers: s.h, data: { autoSourceKind: 'custom', customUrl: url, customJsonPath: 'data.rate', customRateUnit: 'new_syp' } });
      if (r.status() >= 500) { bad.push(`${url} → ${r.status()}`); continue; }
      if (r.status() < 400) { const d = unwrap(await r.json().catch(() => ({}))); if (d?.ok === true || (d?.rate != null && num(d.rate) > 0)) bad.push(`${url} accepted (SSRF)`); }
    }
    expect(bad).toEqual([]);
    noFixture('cron success/fail/stale + min-change threshold scenarios need time control (only SSRF + readability checked)');
  });
  test('[IT-FX-002] display currency across client endpoints: USD only, no SYP @blocking @P0', async () => {
    note('S: owner 15 Nov A-03', 'no SYP / new_syp / ل.س in any client list payload', ['A-03']);
    const c = await as('CLIENTADMIN');
    const leaks: string[] = [];
    for (const p of ['client/finances/summary', 'client/finances/account', 'client/finances/transactions?limit=50', 'client/billing/invoices?limit=20',
      'client/ecommerce-orders?limit=50', 'client/oms/orders?limit=50', 'client/cod-reports', 'client/oms/cod-report', 'client/products?limit=20']) {
      const r = await c.api.get(p, { headers: c.h });
      if (r.status() < 400 && /\bSYP\b|ل\.س|new_syp|old_syp/i.test(await r.text())) leaks.push(p);
    }
    expect(leaks).toEqual([]);
  });
});
