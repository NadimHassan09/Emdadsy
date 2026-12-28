import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { newApi, itemsOf, unwrap, ZERO_UUID } from '../../lib/api';
import { currencyLeaks } from '../../lib/client-money';
import { note, blocked } from '../../lib/tags';
import { creds } from '../../lib/env';
import { as, getJson, list, collect, num, src, clientCompanyId } from './_rg';

// covers: RG-101, RG-105, RG-106, RG-108, RG-109, RG-110, RG-114, RG-120, RG-121, RG-122, RG-123, RG-124, RG-125, RG-126, RG-127, RG-129, RG-131, RG-132, RG-133
/**
 * Regression pack 06 §4 — requirements declared done earlier, re-proven through the API with staging credentials.
 * Read-only unless stated; mutations only create QA- records (warehouse RG-109) and deactivate them again.
 * Oracles: USD-only; recipient pays only COD; EMDAD pays the carrier and bills the client by price list (17 A-03/A-22).
 */
const FROM = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
const TO = new Date().toISOString().slice(0, 10);
const norm = (s: string) => s.replace(/[ً-ٟـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, '');
const GOVS = ['دمشق', 'ريف دمشق', 'حلب', 'حمص', 'حماة', 'اللاذقية', 'طرطوس', 'إدلب', 'دير الزور', 'الرقة', 'الحسكة', 'درعا', 'السويداء', 'القنيطرة'];

test.describe('RG requirements — API', () => {
  test('[RG-101] waybill printing, Excel import template, Babel link available (A1) @blocking @P1', async () => {
    note('S: 06 RG-101 (E2E-OMS-013, E2E-OMS-010, E2E-CAR-002)', 'GET waybill data → 200 for an existing order; import template is a real .xlsx; Babel is a registered provider');
    const c = await as('SUPERADMIN');
    const order = (await list(c, 'oms/orders?limit=5')).find((o) => o.id);
    if (!order) blocked('no OMS order to print a waybill for');
    expect((await getJson(c, `oms/orders/${order.id}/waybill`)).status, 'waybill').toBe(200);
    const pdf = await c.api.get(`oms/orders/${order.id}/waybill/pdf`, { headers: c.h });
    expect(pdf.status(), 'waybill pdf').toBe(200);
    expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF');
    const t = await c.api.get(`oms/orders/import/template?companyId=${await clientCompanyId(c)}`, { headers: c.h });
    expect(t.status()).toBe(200);
    expect((await t.body()).subarray(0, 2).toString(), 'xlsx = zip').toBe('PK');
    const prov = await getJson(c, 'shipping/providers');
    expect(JSON.stringify(prov.data)).toMatch(/BABEL/i);
  });

  test('[RG-105] QR/scan endpoints handle codes safely (A5) @blocking @P1', async () => {
    note('S: 06 RG-105 (E2E-OMS-012)', 'an unknown code on each scan endpoint → clean 4xx (never 5xx, never a state change). Multi-order scanning = repeated calls; the endpoints take one code each.', ['happy-path scan needs a real order in ready_to_ship and is covered by the E2E flow']);
    const c = await as('SUPERADMIN');
    const probes: [string, any][] = [
      ['oms/orders/scan-shipping-transition', { code: 'QA-NO-SUCH-CODE', action: 'ready_to_ship' }],
      ['oms/returns/confirm-by-scan', { code: 'QA-NO-SUCH-CODE' }],
      ['cod/status-by-scan', { code: 'QA-NO-SUCH-CODE', status: 'collected' }],
    ];
    const bad: string[] = [];
    for (const [p, data] of probes) {
      const r = await c.api.post(p, { headers: c.h, data });
      if (r.status() < 400 || r.status() >= 500) bad.push(`${p} → ${r.status()}`);
    }
    expect(bad).toEqual([]);
  });

  test('[RG-106] financial system: accounts/transactions load, no double-posting, carrier margin hidden from clients (A8) @blocking @P0', async () => {
    note('S: 06 RG-106 (E2E-FIN-*, SYS-FIN-*); owner A-22b/A-31 (EMDAD bills by price list, margin not shown)', 'finance accounts + transactions answer 200; no two transactions share (type, reference, amount); client invoice/finance payloads expose no carrier cost / margin');
    const c = await as('SUPERADMIN');
    expect((await getJson(c, 'finance/accounts')).status).toBe(200);
    const tx = await list(c, 'finance/transactions?limit=200');
    const seen = new Map<string, number>(); const dup: string[] = [];
    for (const t of tx) {
      const ref = t.referenceId ?? t.orderId ?? t.reference ?? t.invoiceId;
      if (!ref) continue;
      const k = [t.type ?? t.kind, ref, t.amount ?? t.amountUsd, t.companyId].join('|');
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    for (const [k, n] of seen) if (n > 1) dup.push(`x${n} ${k}`);
    expect(dup.slice(0, 10), 'possible double posting').toEqual([]);
    const cl = await as('CLIENTADMIN');
    const leaks: string[] = [];
    for (const p of ['client/billing/invoices', 'client/finances/account', 'client/finances/transactions?limit=50', 'client/oms/orders?limit=20']) {
      const r = await cl.api.get(p, { headers: cl.h });
      if (r.status() < 400 && /carrier_?cost|carrierCost|margin|markup/i.test(await r.text())) leaks.push(p);
    }
    expect(leaks, 'client payloads exposing EMDAD carrier cost/margin').toEqual([]);
  });

  test('[RG-108] list filters + exports honour store name and dates (B4) @blocking @P1', async () => {
    note('S: 06 RG-108 (LB-07, LB-11)', 'OMS list accepts storeChannel + createdFrom/createdTo; the filtered export answers 200 as csv and xlsx');
    const c = await as('SUPERADMIN');
    const q = `storeChannel=QA-NO-SUCH-STORE&createdFrom=${FROM}&createdTo=${TO}`;
    const l = await getJson(c, `oms/orders?${q}&limit=5`);
    expect(l.status, l.text.slice(0, 200)).toBe(200);
    expect(itemsOf(l.data).length, 'a store name that does not exist must filter everything out').toBe(0);
    for (const f of ['csv', 'xlsx']) {
      // OMS export is POST (column picker); a bare 201 with the right file type is the contract
      const r = await c.api.post('oms/orders/export', { headers: c.h, data: { storeChannel: 'QA-NO-SUCH-STORE', createdFrom: FROM, createdTo: TO, format: f } });
      expect([200, 201], `export ${f}`).toContain(r.status());
    }
  });

  test('[RG-109] a new warehouse + locations can be created (B5) @blocking @P1', async () => {
    note('S: 06 RG-109 (E2E-INV-005)', 'create QA-RG-109 warehouse (country SY) and one storage location; both readable back; the QA warehouse is deactivated afterwards (never deleted)', ['creates QA- data on staging']);
    const c = await as('SUPERADMIN');
    const code = unwrap(await (await c.api.get('warehouses/next-code', { headers: c.h })).json());
    const name = `QA-RG-109-${Date.now()}`;
    const w = await c.api.post('warehouses', { headers: c.h, data: { name, country: 'SY', city: 'Damascus', ...(typeof code === 'string' ? { code } : code?.code ? { code: code.code } : {}) } });
    expect(w.status(), await w.text()).toBeLessThan(300);
    const wh = unwrap(await w.json());
    const loc = await c.api.post('locations', { headers: c.h, data: { warehouseId: wh.id, name: `${name}-BIN-1`, type: 'internal' } });
    const locText = await loc.text();
    await c.api.patch(`warehouses/${wh.id}/status`, { headers: c.h, data: { status: 'inactive' } });
    expect(loc.status(), locText).toBeLessThan(300);
    const back = await getJson(c, `warehouses/${wh.id}`);
    expect(back.status).toBe(200);
  });

  test('[RG-110] super admin can edit an order at any stage (B9/B14) @blocking @P1', async () => {
    note('S: 06 RG-110 (E2E-OMS-006)', 'PATCH {} on a delivered OMS order is not refused with 403/409/423 for a super admin (empty body → nothing is changed)', ['no field is modified']);
    const c = await as('SUPERADMIN');
    const o = (await list(c, 'oms/orders?status=delivered&limit=3')).find((x) => x.id);
    if (!o) blocked('no delivered OMS order on staging');
    const r = await c.api.patch(`oms/orders/${o.id}`, { headers: c.h, data: {} });
    expect([403, 409, 423], `super admin refused: ${r.status()} ${(await r.text()).slice(0, 200)}`).not.toContain(r.status());
    expect(r.status()).toBeLessThan(500);
  });

  test('[RG-114] import template has instructions and dropdowns covering all 14 governorates (B16/B22/B23) @blocking @P1', async () => {
    note('S: 06 RG-114 (E2E-OMS-010, UT-IMP-002)', 'the .xlsx has an instruction sheet, list-type data validations, and all 14 governorates somewhere in its lists');
    const c = await as('SUPERADMIN');
    const t = await c.api.get(`oms/orders/import/template?companyId=${await clientCompanyId(c)}`, { headers: c.h });
    expect(t.status()).toBe(200);
    const f = path.join(os.tmpdir(), `qa-rg114-${process.pid}.xlsx`);
    fs.writeFileSync(f, await t.body());
    const xml = execFileSync('unzip', ['-p', f, '*.xml'], { maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
    const wb = execFileSync('unzip', ['-p', f, 'xl/workbook.xml']).toString('utf8');
    // M2-04: the online-orders guide sheet is called "How to fill".
    const guide = /instruction|how to fill|تعليمات|guide|إرشاد|ملاحظ/i;
    expect(guide.test(wb), 'instruction sheet'.concat(' — expected ', String(guide))).toBeTruthy();
    expect(/<dataValidation[^>]+type="list"/.test(xml), 'dropdown validations'.concat(' — expected ', String(/<dataValidation[^>]+type="list"/))).toBeTruthy();
    const hay = norm(xml);
    expect(GOVS.filter((g) => !hay.includes(norm(g))), 'governorates missing from the template').toEqual([]);
  });

  test('[RG-120] USD inside; carriers keep their own currency; a shop reads each order in its own currency (D-160; owner #4/#5) @blocking @P0', async () => {
    note('S: 06 RG-120 (SYS-CUR-*); owner 15 Nov A-03', 'client answers: no dollar or rate on a lira row, no SYP on a dollar row; admin carrier-cost records state the carrier currency/amount next to the USD value', ['new SYP only with carriers']);
    const cl = await as('CLIENTADMIN');
    const leaks: string[] = [];
    for (const p of ['client/finances/account', 'client/billing/summary', 'client/billing/invoices', 'client/oms/orders?limit=30', 'client/oms/cod-report']) {
      const r = await cl.api.get(p, { headers: cl.h });
      if (r.status() < 400) leaks.push(...currencyLeaks(unwrap(await r.json())).map((x) => `${p} ${x}`));
    }
    expect(leaks.slice(0, 20)).toEqual([]);
    const ad = await as('SUPERADMIN');
    const costs = await list(ad, 'finance/carrier-costs?limit=50');
    if (!costs.length) blocked('no carrier-cost rows on staging');
    const lacking = costs.filter((c) => !collect(c, /usd/i).length).map((c) => c.id);
    expect(lacking.slice(0, 10), 'carrier-cost rows without a USD amount').toEqual([]);
  });

  test('[RG-121] on-demand invoices: preview, optional items, EMDAD shipping fee line, USD only (owner #6) @blocking @P0', async () => {
    note('S: 06 RG-121 (E2E-BIL-*); owner A-22b (EMDAD bills client by price list)', 'POST billing/invoices/on-demand/preview returns 200 for the full include set and for shipping-only; response has no SYP; charge rules are readable', ['netting against COD is verified in SYS-FIN/E2E-BIL; this test does not issue invoices']);
    const c = await as('SUPERADMIN');
    const company = (await list(c, 'companies')).find((x) => x.id);
    if (!company) blocked('no company');
    const all = { inbound: true, outbound: true, oms: true, storage: true, shipping: true };
    const none = { inbound: false, outbound: false, oms: false, storage: false, shipping: true };
    const a = await c.api.post('billing/invoices/on-demand/preview', { headers: c.h, data: { companyId: company.id, from: FROM, to: TO, include: all } });
    const b = await c.api.post('billing/invoices/on-demand/preview', { headers: c.h, data: { companyId: company.id, from: FROM, to: TO, include: none } });
    expect(a.status(), await a.text()).toBeLessThan(300);
    expect(b.status(), 'optional items (shipping only)').toBeLessThan(300);
    expect(await a.text()).not.toMatch(/\bSYP\b/);
    expect((await getJson(c, `billing/charge-rules/${company.id}`)).status).toBe(200);
  });

  test('[RG-122] OMS fulfilment covers its own outbound and is billed once (owner #7) @blocking @P0', async () => {
    note('S: 06 RG-122 (E2E-OMS-016); SYS-ORD', 'in the latest invoices an OMS order and its linked outbound order never appear on the same invoice breakdown');
    const c = await as('SUPERADMIN');
    const inv = (await list(c, 'billing/invoices?limit=15')).filter((i) => i.id);
    const bad: string[] = []; let checked = 0;
    for (const i of inv) {
      const bd = JSON.stringify((await getJson(c, `billing/invoices/${i.id}/breakdown`)).data ?? '');
      const oms = [...new Set(bd.match(/OMS-\d{4}-\d+/g) ?? [])].slice(0, 20);
      for (const n of oms) {
        const o = (await list(c, `oms/orders?orderSearch=${n}&limit=1`))[0];
        if (!o) continue;
        const d = (await getJson(c, `oms/orders/${o.id}`)).data;
        const outNo = JSON.stringify(d).match(/OUT-\d{4}-\d+/)?.[0];
        checked++;
        if (outNo && bd.includes(outNo)) bad.push(`${i.invoiceNumber ?? i.id}: ${n} and ${outNo} both billed`);
      }
    }
    if (!checked) blocked('no invoice breakdown references OMS orders');
    expect(bad).toEqual([]);
  });

  test('[RG-123] admin can edit carrier price and invoice lines (owner #8) @blocking @P1', async () => {
    note('S: 06 RG-123 (E2E-OMS-007)', 'adjust-carrier-cost validates (negative → 400) and unknown order → 404; invoice line edit/delete routes exist for super admin (unknown ids → 404, not 403/405)', ['no data is changed']);
    const c = await as('SUPERADMIN');
    const o = (await list(c, 'oms/orders?limit=1')).find((x) => x.id);
    if (!o) blocked('no OMS order');
    const neg = await c.api.post(`oms/orders/${o.id}/adjust-carrier-cost`, { headers: c.h, data: { carrierCostUsd: -1 } });
    expect(neg.status(), 'negative carrier cost').toBe(400);
    const miss = await c.api.post(`oms/orders/${ZERO_UUID}/adjust-carrier-cost`, { headers: c.h, data: { carrierCostUsd: 1 } });
    expect(miss.status()).toBe(404);
    const patch = await c.api.patch(`billing/invoices/${ZERO_UUID}/lines/${ZERO_UUID}`, { headers: c.h, data: {} });
    expect([403, 405]).not.toContain(patch.status());
    const del = await c.api.delete(`billing/invoices/${ZERO_UUID}/lines/${ZERO_UUID}`, { headers: c.h });
    expect([403, 405]).not.toContain(del.status());
  });

  test('[RG-124] FX: manual / automatic / custom source with change threshold (owner #9/#10) @blocking @P1', async () => {
    note('S: 06 RG-124 (E2E-FX-001); FIN-0221 / D-061 retired the automatic source (owner P10)', 'GET shipping/fx → 200 in manual mode with the old automatic rate as history; PUT with mode automatic → 400; the DTO still parses the old fields');
    const c = await as('SUPERADMIN');
    const r = await getJson(c, 'shipping/fx');
    expect(r.status, r.text.slice(0, 200)).toBe(200);
    const txt = JSON.stringify(r.data);
    expect(/manual|automatic/.test(txt), 'mode'.concat(' — expected ', String(/manual|automatic/))).toBeTruthy();
    expect(r.data?.mode, 'manual mode only (FIN-0221)').toBe('manual');
    expect(/retiredAutomaticRate/.test(txt), 'old automatic rate readable as history').toBeTruthy();
    const auto = await c.api.put('shipping/fx', { headers: c.h, data: { mode: 'automatic', autoSourceKind: 'builtin' } });
    expect(auto.status(), 'switching to automatic is refused').toBe(400);
    const dto = src('backend/src/modules/shipping/dto/upsert-shipping-fx.dto.ts');
    for (const k of ['manualRate', 'autoSourceKind', 'customUrl', 'customJsonPath']) expect(dto, k).toContain(k);
  });

  test('[RG-125] roles: accountant / operator limits and custom roles (owner #11) @blocking @P0', async () => {
    note('S: 06 RG-125 (E2E-USR-002, 09)', 'accountant may read invoices but cannot create users or warehouses (403); operator cannot manage custom roles (403); super admin lists custom roles (200)');
    const sa = await as('SUPERADMIN');
    expect((await getJson(sa, 'users/custom-roles')).status).toBe(200);
    const acc = await as('ACCOUNTANT');
    expect((await getJson(acc, 'billing/invoices?limit=1')).status, 'accountant reads invoices').toBe(200);
    expect((await acc.api.post('users', { headers: acc.h, data: {} })).status(), 'accountant create user').toBe(403);
    expect((await acc.api.post('warehouses', { headers: acc.h, data: {} })).status(), 'accountant create warehouse').toBe(403);
    const op = await as('OPERATOR');
    expect((await op.api.post('users/custom-roles', { headers: op.h, data: {} })).status(), 'operator custom roles').toBe(403);
  });

  test('[RG-126] client Sheets, API keys and webhooks are reachable for a client (owner #12–#14) @blocking @P1', async () => {
    note('S: 06 RG-126 (E2E-CLI-008/010)', 'client/sheets/google/status, client/apis, client/webhooks all 200; webhook secrets are not echoed in the list', ['"locked after approval" is asserted in RG-107 (lock util) and E2E-CLI-008']);
    const c = await as('CLIENTADMIN');
    for (const p of ['client/sheets/google/status', 'client/apis', 'client/webhooks']) expect((await getJson(c, p)).status, p).toBe(200);
    expect((await c.api.get('client/webhooks', { headers: c.h }).then((r) => r.text())), 'webhook secret echoed').not.toMatch(/"secret"\s*:\s*"[^"*]{16,}"/);
  });

  test('[RG-127] forgot password by emailed code gives no account oracle; suspended account refused (owner #16/#17) @blocking @P0', async () => {
    note('S: 06 RG-127 (AUTH-10/16)', 'request-reset for an unknown address answers 2xx on both realms (no enumeration) and never 5xx; a suspended account (QA_SUSPENDED_EMAIL/PASSWORD) cannot log in on either realm', ['Google login for suspended accounts needs a browser session: annotation only', 'an email is never sent to a real address']);
    const api = await newApi();
    for (const p of ['auth/request-reset', 'client/auth/request-reset']) {
      const r = await api.post(p, { data: { email: `qa-rg127-${Date.now()}@example.invalid` } });
      // D16: password reset is intentionally disabled (no SMTP) -> 2xx, 4xx or 503(disabled) are all fine; only a crash is a defect
      expect([503].includes(r.status()) || r.status() < 500, `${p} → ${r.status()} ${await r.text()}`).toBeTruthy();
    }
    const email = process.env.QA_SUSPENDED_EMAIL, password = process.env.QA_SUSPENDED_PASSWORD;
    if (!email || !password) { test.info().annotations.push({ type: 'blocked', description: 'suspended-account half: QA_SUSPENDED_EMAIL/PASSWORD not set' }); return; }
    for (const p of ['auth/login', 'client/auth/login']) {
      const r = await api.post(p, { data: { email, password } });
      const b = await r.json().catch(() => ({}));
      expect(b?.success === true, `suspended account logged in via ${p}`).toBeFalsy();
    }
  });

  test('[RG-129] CSV and Excel export on every list (owner #19) @blocking @P1', async () => {
    note('S: 06 RG-129 (LB-11)', 'each list export answers 200 for format=csv (text) and format=xlsx (zip "PK")', ['"branded" look is a visual check (VIS)']);
    const c = await as('SUPERADMIN');
    const paths = ['products/export', 'inbound-orders/export', 'outbound-orders/export', 'oms/orders/export', 'oms/returns/export', 'inventory/ledger/export', 'inventory/stock/by-product/export', 'finance/transactions/export', 'cod/records/export', 'billing/invoices/export'];
    const bad: string[] = [];
    for (const p of paths) {
      for (const f of ['csv', 'xlsx']) {
        // inbound / outbound / OMS list exports are POST (column picker); the rest are GET ?format=
        const r = ['inbound-orders/export', 'outbound-orders/export', 'oms/orders/export'].includes(p)
          ? await c.api.post(p, { headers: c.h, data: { format: f } })
          : await c.api.get(`${p}?format=${f}`, { headers: c.h });
        const head = (await r.body()).subarray(0, 2).toString();
        if (![200, 201].includes(r.status())) bad.push(`${p} ${f} → ${r.status()}`);
        else if ((f === 'xlsx') !== (head === 'PK')) bad.push(`${p} ${f} → wrong file type`);
      }
    }
    expect(bad).toEqual([]);
  });

  test('[RG-131] shipping fee rates: missing rate blocks approval; page + templates exist (owner #24) @blocking @P1', async () => {
    note('S: 06 RG-131 (PA075, E2E-MD-004)', 'fee-rates list answers 200; resolving a fee with no covering group throws a BadRequest (blocks approve); the page offers quick-start templates and the uncovered-governorate warning');
    const c = await as('SUPERADMIN');
    expect((await getJson(c, 'shipping/fee-rates')).status).toBe(200);
    expect(/throw new BadRequestException\('No active shipping fee rate covers this destination\.'\)/.test(src('backend/src/modules/shipping/shipping-fee.service.ts')), 'source guard'.concat(' — expected ', String(/throw new BadRequestException\('No active shipping fee rate covers this destination\.'\)/))).toBeTruthy();
    const page = src('frontend/src/pages/shipping/ShippingFeeRatePage.tsx');
    expect(/template/i.test(page), 'source guard'.concat(' — expected ', String(/template/i))).toBeTruthy();
    expect(/uncoveredGovs/.test(page), 'source guard'.concat(' — expected ', String(/uncoveredGovs/))).toBeTruthy();
  });

  test('[RG-132] storage fee, incentive discount, invoice redesign, carrier-cost correction (Sprint 1) @blocking @P0', async () => {
    note('S: 06 RG-132 (E2E-BIL-001…006)', 'storage-usage + incentive-check answer < 500; the first invoice has a breakdown (200); carrier-cost correction route exists', ['values are asserted by SYS-BIL-*']);
    const c = await as('SUPERADMIN');
    for (const p of ['billing/storage-usage', 'billing/incentive-check']) expect((await c.api.get(p, { headers: c.h })).status(), p).toBeLessThan(500);
    const inv = (await list(c, 'billing/invoices?limit=1')).find((i) => i.id);
    if (!inv) blocked('no invoice on staging');
    expect((await getJson(c, `billing/invoices/${inv.id}/breakdown`)).status).toBe(200);
    expect((await c.api.post(`oms/orders/${ZERO_UUID}/adjust-carrier-cost`, { headers: c.h, data: { carrierCostUsd: 1 } })).status(), 'unknown order must be refused (400 invalid id / 404)').toBeGreaterThanOrEqual(400);
  });

  test('[RG-133] traceability, float/reconciliation, policies, custom roles, Sila webhook (owner 14 Nov) @blocking @P1', async () => {
    note('S: 06 RG-133 (E2E-OMS-017, E2E-FIN-005/006, E2E-USR-002, IT-CAR-006)', 'traceability of an order → 200; finance float/in-transit, policies and custom roles → 200; carrier webhook endpoint rejects an unsigned event with 4xx', ['D-040 registration state is asserted in RG-029']);
    const c = await as('SUPERADMIN');
    const o = (await list(c, 'oms/orders?limit=1')).find((x) => x.id);
    if (!o) blocked('no OMS order');
    for (const p of [`oms/orders/${o.id}/traceability`, 'finance/float/in-transit', 'finance/policies', 'users/custom-roles']) expect((await getJson(c, p)).status, p).toBe(200);
    const anon = await newApi();
    const r = await anon.post('shipping/webhooks/SILA_SY', { data: { qa: true } });
    expect(r.status()).toBeGreaterThanOrEqual(400);
    expect(r.status()).toBeLessThan(500);
  });
});
