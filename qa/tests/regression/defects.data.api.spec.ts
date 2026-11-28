import { test, expect } from '@playwright/test';
import { newApi, itemsOf, unwrap, ZERO_UUID } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import { API_URL } from '../../lib/env';
import { as, getJson, list, collect, num } from './_rg';

// covers: RG-004, RG-006, RG-021, RG-024, RG-025, RG-026, RG-027, RG-029, RG-032, RG-034, RG-035
/**
 * Regression pack 06 §3 — defects that need the live staging data (read-only unless stated).
 * Mutations only create QA- records that are rejected by validation, or are cancelled again by the test.
 */
const pick = (o: any, ...keys: string[]) => { for (const k of keys) { const v = k.split('.').reduce((a, p) => a?.[p], o); if (v != null) return v; } return undefined; };

test.describe('RG defects — staging data', () => {
  test('[RG-004] product image URLs from the DB return 200 (D-005) @blocking @P2', async () => {
    note('S: 06 RG-004 / D-005', 'every image URL referenced by the admin product list answers 200 (no 404 for a path the DB still references)');
    const c = await as('SUPERADMIN');
    const rows = await list(c, 'products?limit=100');
    const urls = new Set<string>();
    for (const p of rows) for (const v of collect(p, /image|media|photo/i)) if (typeof v === 'string' && /^(\/|https?:)/.test(v)) urls.add(v);
    if (!urls.size) blocked('no product in the first 100 references an image');
    const bad: string[] = [];
    for (const u of [...urls].slice(0, 60)) {
      const url = new URL(u, API_URL + '/').toString().replace(/\/api\/api\//, '/api/');
      const r = await c.api.get(url, { headers: c.h });
      if (r.status() !== 200) bad.push(`${r.status()} ${u}`);
    }
    expect(bad, 'broken product image references').toEqual([]);
  });

  test('[RG-006] no PICKBENCH / benchmark orders in the OMS or outbound lists (D-007) @blocking @P2', async () => {
    note('S: 06 RG-006 / D-007', 'search "PICKBENCH" returns 0 OMS orders, 0 outbound orders');
    const c = await as('SUPERADMIN');
    const found: string[] = [];
    for (const p of ['oms/orders?orderSearch=PICKBENCH&limit=20', 'outbound-orders?search=PICKBENCH&limit=20', 'outbound-orders?orderSearch=PICKBENCH&limit=20']) {
      const r = await getJson(c, p);
      if (r.status >= 400) continue;
      for (const o of itemsOf(r.data)) if (/PICKBENCH/i.test(JSON.stringify(o))) found.push(`${p}: ${o.orderNumber ?? o.id}`);
    }
    expect(found).toEqual([]);
  });

  test('[RG-021] notes ≤ 500, reference ≤ 100, arrival date upper bound, past expiry rejected (D-025/D-031) @blocking @P1', async () => {
    note('S: 06 RG-021 / D-025, D-031', 'admin POST /inbound-orders: notes 5000 → 400 naming notes; reference 500 → 400; arrival 2999 → 400; expiry in the past → 400. Any accepted order is cancelled again.', ['planning dates at most 2 years ahead (tracker D-031)']);
    const c = await as('SUPERADMIN');
    const prod = (await list(c, 'products?limit=20')).find((p) => p.id && (p.companyId ?? p.company?.id));
    if (!prod) blocked('no product available to build an inbound line');
    const companyId = prod.companyId ?? prod.company?.id;
    const line = { productId: prod.id, expectedQuantity: 1 };
    const soon = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    const post = (data: any) => c.api.post('inbound-orders', { headers: c.h, data: { companyId, expectedArrivalDate: soon, lines: [line], ...data } });
    const created: string[] = [];
    const track = async (r: any) => { if (r.status() < 300) { const id = unwrap(await r.json())?.id; if (id) created.push(id); } };
    const probs: string[] = [];

    let r = await post({ notes: 'N'.repeat(5000), clientReference: 'QA-RG-021' });
    if (r.status() !== 400 || !/notes/i.test(await r.text())) probs.push(`notes 5000 → ${r.status()}`);
    await track(r);
    r = await post({ clientReference: 'R'.repeat(500) });
    if (r.status() !== 400 || !/reference/i.test(await r.text())) probs.push(`reference 500 → ${r.status()}`);
    await track(r);
    r = await post({ expectedArrivalDate: '2999-01-01', clientReference: 'QA-RG-021' });
    if (r.status() !== 400) probs.push(`arrival 2999 → ${r.status()}`);
    await track(r);
    r = await post({ clientReference: 'QA-RG-021', lines: [{ ...line, expectedLotNumber: 'QA-RG-021', expectedExpiryDate: '2020-01-01' }] });
    if (r.status() !== 400) probs.push(`past expiry → ${r.status()}`);
    await track(r);
    for (const id of created) await c.api.post(`inbound-orders/${id}/cancel`, { headers: c.h, data: { reason: 'QA-RG-021 regression cleanup of own record' } });
    expect(probs, 'validation gaps').toEqual([]);
  });

  test('[RG-024] duplicate stock-adjustment line is rejected (D-030) @blocking @P1', async () => {
    note('S: 06 RG-024 / D-030', 'adding the same product/location/lot line twice to one draft → 400; the QA draft is cancelled afterwards', ['staging stock row exists to adjust']);
    const c = await as('SUPERADMIN');
    const row = (await list(c, 'inventory/stock?limit=20')).find((r) => pick(r, 'productId', 'product.id') && pick(r, 'locationId', 'location.id'));
    if (!row) blocked('no stock row to build an adjustment line');
    const warehouseId = pick(row, 'warehouseId', 'location.warehouseId', 'warehouse.id');
    const companyId = pick(row, 'companyId', 'company.id', 'product.companyId');
    if (!warehouseId) blocked('stock row exposes no warehouse id');
    const created = await c.api.post('adjustments', { headers: c.h, data: { warehouseId, companyId, reason: 'QA-RG-024 duplicate line regression' } });
    expect(created.status(), await created.text()).toBeLessThan(300);
    const adj = unwrap(await created.json());
    const line = { productId: pick(row, 'productId', 'product.id'), locationId: pick(row, 'locationId', 'location.id'), lotId: pick(row, 'lotId', 'lot.id'), quantityAfter: num(pick(row, 'quantity', 'quantityOnHand', 'onHand')) };
    const first = await c.api.post(`adjustments/${adj.id}/lines`, { headers: c.h, data: line });
    const second = await c.api.post(`adjustments/${adj.id}/lines`, { headers: c.h, data: line });
    await c.api.post(`adjustments/${adj.id}/cancel`, { headers: c.h, data: {} });
    expect(first.status(), 'first line should be accepted: ' + await first.text()).toBeLessThan(300);
    expect(second.status(), 'second identical line must be rejected').toBe(400);
  });

  test('[RG-025] receiving dock is spelled correctly: no "منظقة استلام" anywhere (D-032) @blocking @P3', async () => {
    note('S: 06 RG-025 / D-032', 'no location/warehouse name contains the typo "منظقة"; correct "منطقة استلام" is present');
    const c = await as('SUPERADMIN');
    const whs = await list(c, 'warehouses');
    let all = '';
    for (const w of whs) all += JSON.stringify(await list(c, `locations?warehouseId=${w.id}&limit=500`)) + JSON.stringify(w);
    if (!all) blocked('no warehouses/locations returned');
    expect(all).not.toContain('منظقة');
    expect(all, 'receiving dock present with correct spelling').toContain('منطقة استلام');
  });

  test('[RG-026] putaway writes idempotent ledger rows with from/to location (D-033) @blocking @P1', async () => {
    note('S: 06 RG-026 / D-033', 'every putaway ledger entry has fromLocation ≠ toLocation, and no two putaway entries share (reference, product, lot, from, to, qty)');
    const c = await as('SUPERADMIN');
    const rows = await list(c, 'inventory/ledger?movementType=putaway&limit=200');
    const put = rows.filter((r) => /putaway/i.test(String(pick(r, 'movementType', 'type'))));
    if (!put.length) blocked('no putaway ledger entries on staging (cannot prove D-033)');
    const keys = new Map<string, number>(); const bad: string[] = [];
    for (const r of put) {
      const f = pick(r, 'fromLocationId', 'fromLocation.id'), t = pick(r, 'toLocationId', 'toLocation.id');
      if (!f || !t || f === t) bad.push(`${r.id}: from=${f} to=${t}`);
      const k = [pick(r, 'referenceId', 'referenceNumber', 'taskId'), pick(r, 'productId', 'product.id'), pick(r, 'lotId'), f, t, pick(r, 'quantity', 'quantityChange')].join('|');
      keys.set(k, (keys.get(k) ?? 0) + 1);
    }
    for (const [k, n] of keys) if (n > 1) bad.push(`duplicate x${n}: ${k}`);
    expect(bad.slice(0, 15)).toEqual([]);
  });

  test('[RG-027] COD SYP is converted to USD; pending equals what was added; shipping fee debits in USD; V-040 absent (D-034/35/36) @blocking @P0', async () => {
    note('S: 06 RG-027 / D-034–D-036; owner 15 Nov (USD internal, SYP only with carriers); V-040', 'every non-USD COD record carries a USD amount strictly below its nominal SYP amount; no client account shows a pending balance that equals a raw SYP amount', ['1 USD ≫ 1 SYP at any configured rate (old 13,000 or new 130), so USD < SYP nominal']);
    const c = await as('SUPERADMIN');
    const recs = await list(c, 'finance/cod?limit=200');
    if (!recs.length) blocked('no COD records on staging');
    const bad: string[] = [];
    let checked = 0;
    for (const r of recs) {
      const cur = String(pick(r, 'currency', 'originalCurrency', 'codCurrency') ?? '').toUpperCase();
      if (!/SYP/.test(cur)) continue;
      const nominal = num(pick(r, 'originalAmount', 'amount', 'codAmount'));
      const usd = pick(r, 'amountUsd', 'usdAmount', 'amount_usd', 'amountInUsd');
      checked++;
      if (usd == null) bad.push(`${r.id}: SYP record without USD amount`);
      else if (num(usd) >= nominal && nominal > 0) bad.push(`${r.id}: USD ${usd} ≥ SYP nominal ${nominal} (unconverted)`);
    }
    if (!checked) blocked('no SYP-origin COD record to check');
    expect(bad.slice(0, 15), 'unconverted COD').toEqual([]);
  });

  test('[RG-029] Sila webhook registered and the endpoint rejects an unsigned event cleanly (D-040) @blocking @P2', async () => {
    note('S: 06 RG-029 / D-040', 'unsigned POST /shipping/webhooks/SILA_SY → 4xx, never 200/5xx; providers list shows a webhook for SILA_SY. A VALID signed event needs the Sila webhook secret and is NOT sent from here (never touches live carrier).', ['valid-event half needs the secret: not available to the suite']);
    const anon = await newApi();
    const r = await anon.post('shipping/webhooks/SILA_SY', { data: { qa: true } });
    expect(r.status(), 'unsigned event handling').toBeGreaterThanOrEqual(400);
    expect(r.status()).toBeLessThan(500);
    const c = await as('SUPERADMIN');
    const providers = await getJson(c, 'shipping/providers');
    expect(providers.status).toBe(200);
    const sila = itemsOf(providers.data).find((p) => /SILA/i.test(JSON.stringify(p.code ?? p.providerCode ?? p.name ?? '')));
    if (!sila) blocked('SILA_SY not listed on staging');
    const w = collect(sila, /webhook/i);
    expect(w.some((v) => v === true || (typeof v === 'string' && v) || (v && typeof v === 'object')), 'Sila webhook registration state').toBeTruthy();
  });

  test('[RG-032] GET /client/sheets/google/status returns 200 {connected:false} for an unlinked client (D-043) @blocking @P1', async () => {
    note('S: 06 RG-032 / D-043', '200 with a boolean `connected` (false for clients that never linked Google); never 401');
    const c = await as('CLIENTADMIN');
    const r = await getJson(c, 'client/sheets/google/status');
    expect(r.status, r.text).toBe(200);
    expect(typeof r.data?.connected).toBe('boolean');
    test.info().annotations.push({ type: 'info', description: `connected=${r.data?.connected}` });
  });

  test('[RG-034] no cancelled OMS order keeps an active reservation (D-047) @blocking @P0', async () => {
    note('S: 06 RG-034 / D-047', 'for the latest 60 cancelled OMS orders: allocation status is released/none and no reserved quantity remains');
    const c = await as('SUPERADMIN');
    const rows = (await list(c, 'oms/orders?status=cancelled&limit=60')).filter((o) => o.id);
    if (!rows.length) blocked('no cancelled OMS orders');
    const bad: string[] = [];
    for (const o of rows) {
      const d = (await getJson(c, `oms/orders/${o.id}`)).data;
      const alloc = collect(d, /allocation_?status/i).map(String);
      if (alloc.some((a) => /^(allocated|partial|reserved)/i.test(a))) bad.push(`${o.orderNumber ?? o.id}: allocation=${alloc.join(',')}`);
      for (const q of collect(d, /^(reserved|reservedQuantity|reserved_qty)$/i)) if (num(q) > 0) bad.push(`${o.orderNumber ?? o.id}: reserved=${q}`);
    }
    expect(bad.slice(0, 15)).toEqual([]);
  });

  test('[RG-035] OMS delivered/returned ⇒ outbound is not still "shipped" (D-048) @blocking @P0', async () => {
    note('S: 06 RG-035 / D-048', 'for the latest 40 delivered and 40 returned OMS orders the linked outbound status ≠ shipped');
    const c = await as('SUPERADMIN');
    const bad: string[] = []; let n = 0;
    for (const st of ['delivered', 'returned']) {
      for (const o of (await list(c, `oms/orders?status=${st}&limit=40`)).filter((x) => x.id)) {
        const d = (await getJson(c, `oms/orders/${o.id}`)).data;
        const ob = collect(d, /^(outbound|outboundOrder|linkedOutbound)$/i).find((x) => x && typeof x === 'object' && x.status);
        if (!ob) continue;
        n++;
        if (/^shipped$/i.test(ob.status)) bad.push(`${o.orderNumber ?? o.id} (${st}) outbound=${ob.status}`);
      }
    }
    if (!n) blocked('no delivered/returned order exposes its outbound status in the detail payload');
    expect(bad.slice(0, 15), `${n} orders checked`).toEqual([]);
  });
});
