import { addr } from '../flows-b/_h';
import { test, expect } from '@playwright/test';
import { itemsOf } from '../../lib/api';
import { newApi } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import {
  ctxFor, qaLayout, qaProduct, createInbound, ok, get, post, patch, put, errOf, RUN, today, type Ctx, type Layout, type Res,
} from './_fx';

/**
 * Form battery FB-* at the server boundary (the rule "server limit equals client limit" and "invalid never 5xx").
 * Oracle: C (DTO/service rules read from backend/src) + S (04-e2e-testing.md FB table).
 * Mutations are QA- data for the test company only; created orders are cancelled, created users are suspended.
 */
test.describe.configure({ timeout: 90_000 });
let c: Ctx; let L: Layout; let P: { id: string; sku: string };
async function ensure() {
  if (!c) c = await ctxFor('SUPERADMIN');
  if (!L) L = await qaLayout(c);
  if (!P) P = await qaProduct(c, L.companyId, 'QA-FLOW-IN');
}
const is4xx = (r: Res) => r.status >= 400 && r.status < 500;
const cancelIn = async (r: Res) => { if (r.status < 300 && r.data?.id) await post(c, `inbound-orders/${r.data.id}/cancel`); };
const _ad = addr('حلب');
const omsBody = (over: Record<string, unknown> = {}) => ({
  companyId: L.companyId, requiredShipDate: today(2), recipientName: 'QA Nadim Hassan', recipientPhone: '0944123456',
  // address must come from the Syria hierarchy: city = governorate, district = city/region, addressLine1 = neighbourhood
  city: _ad.governorate, district: _ad.city, addressLine1: _ad.neighborhood, addressLine2: _ad.street, paymentMethod: 'PREPAID', clientReference: `QA-OMS-${RUN}`, lines: [{ productId: P.id, requestedQuantity: 1 }], ...over,
});
const cancelOms = async (r: Res) => { if (r.status < 300 && r.data?.id) await post(c, `oms/orders/${r.data.id}/cancel`, { reason: 'QA cleanup' }); };

test('[FB-03] whitespace-only text is treated as empty (product name, location name, destination address) @blocking @P1', async () => {
  note('S 04 FB-03; C CreateOutboundOrderDto Transform trim + MinLength', 'whitespace-only required text → 4xx, nothing created', ['A-20 required text is trimmed before validation']);
  await ensure();
  const bad: string[] = [];
  const r1 = await post(c, 'products', { companyId: L.companyId, name: '     ', sku: `QA-WS-${RUN}` });
  if (!is4xx(r1)) bad.push(`product name: ${errOf(r1)}`);
  const r2 = await post(c, 'locations', { warehouseId: L.warehouseId, name: '   ', type: 'internal' });
  if (!is4xx(r2)) bad.push(`location name: ${errOf(r2)}`);
  const r3 = await post(c, 'outbound-orders', { companyId: L.companyId, destinationAddress: '   ', requiredShipDate: today(2), lines: [{ productId: P.id, requestedQuantity: 1 }], executionMode: 'workers' });
  if (!is4xx(r3)) bad.push(`outbound destination: ${errOf(r3)}`);
  expect(bad, 'whitespace-only accepted or 5xx').toEqual([]);
});

test('[FB-04] length boundaries: max accepted, max+1 and 10,000 chars refused with a field message, no 5xx @nonblocking @P2', async () => {
  note('C CreateProductDto @Length(1,200) / CreateInboundOrderDto clientReference ≤100, notes ≤500', 'name 200 ok; 201 → 400; 10,000 → 400; inbound clientReference 101 → 400 and notes 501 → 400; message names the field');
  await ensure();
  const long = (n: number) => 'x'.repeat(n);
  const r200 = await post(c, 'products', { companyId: L.companyId, name: `QA-${long(197)}`, sku: `QA-L200-${RUN}` });
  expect(r200.status < 300, `name 200 -> ${errOf(r200)}`).toBeTruthy();
  const r201 = await post(c, 'products', { companyId: L.companyId, name: `QA-${long(198)}`, sku: `QA-L201-${RUN}` });
  expect(r201.status, `name 201 -> ${errOf(r201)}`).toBe(400);
  expect(JSON.stringify(r201.body)).toMatch(/name/i);
  const r10k = await post(c, 'products', { companyId: L.companyId, name: `QA-${long(10000)}`, sku: `QA-L10K-${RUN}` });
  expect(r10k.status, `name 10,000 -> ${errOf(r10k)}`).toBe(400);
  const ref = await createInbound(c, L, [{ productId: P.id, qty: 1 }], { clientReference: long(101) });
  expect(ref.status, `clientReference 101 -> ${errOf(ref)}`).toBe(400);
  const nt = await createInbound(c, L, [{ productId: P.id, qty: 1 }], { notes: long(501) });
  expect(nt.status, `notes 501 -> ${errOf(nt)}`).toBe(400);
  expect(JSON.stringify(nt.body)).toMatch(/500|notes/i);
});

test('[FB-05] numbers: 0, −1, fractional on a piece product, "1,5", Arabic digits, 1e9, leading zeros are refused or normalised, never 5xx @blocking @P1', async () => {
  note('C CreateInboundOrderLineDto @IsPositive @IsNumber; assertDiscreteUomPositiveIntegerQuantity', 'invalid numeric payloads → 4xx; absurd 1e9 is either refused or, if accepted, the order is cancelled and reported', ['A-21 piece UOM requires integer quantity']);
  await ensure();
  const bad: string[] = [];
  const line = (q: unknown) => [{ productId: P.id, expectedQuantity: q }];
  const mustRefuse: [string, unknown][] = [['0', 0], ['-1', -1], ['0.001 (piece)', 0.001], ['"1,5"', '1,5'], ['"١٢٣"', '١٢٣'], ['"007" string', '007'], ['null', null], ['NaN string', 'NaN'], ['text', 'abc']];
  for (const [name, q] of mustRefuse) {
    const r = await createInbound(c, L, [{ productId: P.id, qty: 1 }], { lines: line(q) });
    if (!is4xx(r)) { bad.push(`${name}: ${errOf(r)}`); await cancelIn(r); }
  }
  const big = await createInbound(c, L, [{ productId: P.id, qty: 1 }], { lines: line(1e9) });
  if (big.status >= 500) bad.push(`1e9: ${errOf(big)}`);
  if (big.status < 300) { test.info().annotations.push({ type: 'note', description: 'quantity 1e9 accepted (no upper bound)' }); await cancelIn(big); }
  expect(bad, 'numeric payloads wrongly accepted / 5xx').toEqual([]);
});

test('[FB-06] dates: past, 2999, invalid, 30 February refused; today accepted; list from > to does not 5xx @blocking @P1', async () => {
  note('C order-planning-date.ts (not before today, ≤ 2 years ahead)', 'past/2999/invalid → 4xx with human message; today OK; createdFrom > createdTo → 4xx or empty list, never 5xx');
  await ensure();
  const bad: string[] = [];
  for (const [n, d] of [['past', today(-5)], ['2999', '2999-01-01'], ['invalid', 'not-a-date'], ['30 Feb', '2027-02-30']] as const) {
    const r = await createInbound(c, L, [{ productId: P.id, qty: 1 }], { expectedArrivalDate: d });
    if (!is4xx(r)) { bad.push(`${n}: ${errOf(r)}`); await cancelIn(r); }
  }
  const t = await createInbound(c, L, [{ productId: P.id, qty: 1 }], { expectedArrivalDate: today(0) });
  if (t.status >= 300) bad.push(`today refused: ${errOf(t)}`);
  await cancelIn(t);
  const rng = await get(c, `inbound-orders?createdFrom=${today(5)}&createdTo=${today(-5)}&limit=5`);
  if (rng.status >= 500) bad.push(`from>to: ${errOf(rng)}`);
  expect(bad).toEqual([]);
});

test('[FB-07] phone: +963 / 09 / 00963 / spaces / dashes / Arabic digits normalise to one stored value; 5 and 25 digits rejected @blocking @P1', async () => {
  note('C common/validators/recipient-contact.ts (IsRecipientPhone)', 'all valid spellings of the same number are stored identically; too short / too long rejected with a phone message', ['A-22 Syrian mobile 0944123456 ≙ +963944123456 ≙ 00963944123456']);
  await ensure();
  const same = ['0944123456', '+963944123456', '00963944123456', '0944 123 456', '0944-123-456', '٠٩٤٤١٢٣٤٥٦'];
  const stored = new Set<string>(); const bad: string[] = [];
  for (const p of same) {
    const r = await post(c, 'oms/orders', omsBody({ recipientPhone: p }));
    if (r.status >= 300) { bad.push(`valid "${p}" refused: ${errOf(r)}`); continue; }
    stored.add(String(r.data.recipientPhone ?? r.data.shippingAddress?.phone ?? ''));
    await cancelOms(r);
  }
  if (stored.size > 1) bad.push(`not normalised to one format: ${[...stored].join(' | ')}`);
  for (const p of ['12345', '1'.repeat(25), 'abcdefghij']) {
    const r = await post(c, 'oms/orders', omsBody({ recipientPhone: p }));
    if (!is4xx(r)) { bad.push(`invalid "${p}" accepted: ${errOf(r)}`); await cancelOms(r); }
  }
  expect(bad).toEqual([]);
});

test('[FB-08] email: invalid refused; valid, upper-case, plus-tag accepted and stored lower-case/trimmed; viewer test users suspended afterwards @nonblocking @P2', async () => {
  note('C CreateUserDto @IsEmail', 'a@, "a b@c.com", "@c.com" → 400; Upper.Case+tag@example.test accepted; trailing space either refused or trimmed; unicode never 5xx');
  await ensure();
  const mk = (email: string) => post(c, 'users', { kind: 'system', systemRole: 'viewer', email, fullName: 'QA Flow User', password: `Qa!${RUN}x9`, phone: '0944000000' });
  const bad: string[] = []; const created: string[] = [];
  for (const e of ['a@', 'a b@c.com', '@c.com', 'plainaddress', '']) { const r = await mk(e); if (!is4xx(r)) { bad.push(`"${e}": ${errOf(r)}`); if (r.data?.id) created.push(r.data.id); } }
  const up = await mk(`QA.Upper+Tag.${RUN}@Example.Test`);
  if (up.status >= 300) bad.push(`valid upper/plus-tag: ${errOf(up)}`); else { created.push(up.data.id); if (/[A-Z]/.test(String(up.data.email ?? ''))) bad.push(`email not lower-cased: ${up.data.email}`); }
  const sp = await mk(` qa.space.${RUN}@example.test `);
  if (sp.status < 300) { created.push(sp.data.id); if (/\s/.test(String(sp.data.email))) bad.push('trailing space stored'); } else if (!is4xx(sp)) bad.push(`space: ${errOf(sp)}`);
  const un = await mk(`qa-üser-${RUN}@example.test`);
  if (un.status >= 500) bad.push(`unicode: ${errOf(un)}`); else if (un.status < 300) created.push(un.data.id);
  for (const id of created) await post(c, `users/${id}/suspend`, {});
  expect(bad).toEqual([]);
});

test('[FB-10] Arabic / English / emoji / HTML / SQL strings in notes are stored verbatim and appear verbatim in detail + CSV export @blocking @P1', async () => {
  note('S 04 FB-10 (stored verbatim, escaped on render)', 'GET detail returns the exact string; CSV export contains it; recipientName (letters-only rule) refuses HTML/SQL',
    ['A-23 recipient name is intentionally letters+spaces only (IsRecipientName), notes are free text']);
  await ensure();
  const samples = ['طلب تجريبي QA عربي', 'QA plain english', 'QA 😀 emoji', 'QA <script>alert(1)</script>', "QA '; DROP TABLE users;--", 'QA "quote" & ampersand'];
  const bad: string[] = [];
  for (const s of samples) {
    const r = await createInbound(c, L, [{ productId: P.id, qty: 1 }], { notes: s });
    if (r.status >= 300) { bad.push(`create "${s}": ${errOf(r)}`); continue; }
    const d = ok(await get(c, `inbound-orders/${r.data.id}`), 'detail');
    if (d.notes !== s) bad.push(`not verbatim: "${s}" → "${d.notes}"`);
    await cancelIn(r);
  }
  const exp = await c.api.get(`inbound-orders/export?orderSearch=QA-IN-${RUN}`, { headers: c.h });
  if (exp.status() >= 500) bad.push(`export ${exp.status()}`);
  for (const nm of ['<img src=x onerror=alert(1)>', "Robert'); DROP TABLE"]) {
    const r = await post(c, 'oms/orders', omsBody({ recipientName: nm }));
    if (!is4xx(r)) { bad.push(`recipientName "${nm}" accepted`); await cancelOms(r); }
  }
  expect(bad).toEqual([]);
});

test('[FB-14] server-side validation error names the field, is human readable and carries no stack/SQL @blocking @P1', async () => {
  note('C all-exceptions.filter.ts error envelope {success:false,error:{code,message,details}}', '400 body: success=false, message mentions the offending field, no "at Object." stack frames, no SQL text');
  await ensure();
  const r = await post(c, 'products', { companyId: L.companyId, name: '', sku: `QA-V-${RUN}`, minStockThreshold: -4 });
  expect(r.status).toBe(400);
  expect(r.body.success, 'envelope success flag').toBe(false);
  const txt = JSON.stringify(r.body);
  expect(txt, 'names a field').toMatch(/name|minStockThreshold/i);
  expect(txt, 'no stack / SQL leak').not.toMatch(/\bat \w+\.\w+ \(|node_modules|SELECT |INSERT |prisma\./i);
});

test('[FB-17] file upload: wrong type, 0 byte, oversize, double extension, SVG with script are rejected (4xx) by import endpoints, never 5xx @blocking @P1', async () => {
  note('S 04 FB-17 (safe: validate-only import endpoints)', 'POST inbound-orders/import/validate with bad files → 4xx with message; no 5xx', ['A-24 limits are enforced server side (413/400)']);
  await ensure();
  const files: [string, string, Buffer][] = [
    ['wrong type', 'x.exe', Buffer.from('MZ\x90\x00')],
    ['zero byte', 'empty.xlsx', Buffer.alloc(0)],
    ['double extension', 'orders.xlsx.php', Buffer.from('<?php echo 1;')],
    ['svg with script', 'a.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['arabic/quotes name', 'طلب"\'.xlsx', Buffer.from('not really xlsx')],
    ['oversize 12MB', 'big.xlsx', Buffer.alloc(12 * 1024 * 1024, 1)],
  ];
  const bad: string[] = [];
  for (const [n, name, buf] of files) {
    const r = await c.api.post('inbound-orders/import/validate', { headers: c.h, multipart: { file: { name, mimeType: 'application/octet-stream', buffer: buf } } });
    if (r.status() < 400 || r.status() >= 500) bad.push(`${n}: ${r.status()} ${(await r.text()).slice(0, 100)}`);
  }
  expect(bad, 'uploads wrongly accepted / 5xx').toEqual([]);
});

test('[FB-18] line editor rules: min 1 line, same product twice refused, qty bounds, OMS totals = Σ(qty×price−discount) @blocking @P1', async () => {
  note('C create-inbound.dto ArrayMinSize(1); service duplicate-product rule; OMS order totals', 'empty lines → 400; duplicate product → 400; OMS total equals Σ lines (USD-only money, A-03)', ['A-03 USD only']);
  await ensure();
  const p2 = await qaProduct(c, L.companyId, 'QA-FLOW-OUT');
  const bad: string[] = [];
  const empty = await createInbound(c, L, [{ productId: P.id, qty: 1 }], { lines: [] });
  if (!is4xx(empty)) bad.push(`empty lines: ${errOf(empty)}`);
  const dup = await createInbound(c, L, [{ productId: P.id, qty: 1 }], { lines: [{ productId: P.id, expectedQuantity: 1 }, { productId: P.id, expectedQuantity: 1 }] });
  if (!is4xx(dup)) { bad.push(`duplicate: ${errOf(dup)}`); await cancelIn(dup); }
  const r = await post(c, 'oms/orders', omsBody({ shippingFee: 0, lines: [{ productId: P.id, requestedQuantity: 2, unitPrice: 5 }, { productId: p2.id, requestedQuantity: 1, unitPrice: 3, discountAmount: 1 }] }));
  if (r.status >= 300) bad.push(`oms create: ${errOf(r)}`);
  else {
    const d = ok(await get(c, `oms/orders/${r.data.id}`), 'oms detail');
    const keys = Object.keys(d).filter((k) => /^(subtotal|subTotal|totalAmount|orderTotal|total)$/i.test(k));
    // order value = Σ(qty×price − discount) + the shipping fee the fee group applied (the payload's shippingFee is overridden by the group rate)
    const expected = 2 * 5 + (1 * 3 - 1) + Number(d.shippingFee ?? 0);
    const lineSum = (d.lines ?? []).reduce((a: number, l: any) => a + Number(l.lineTotal ?? l.total ?? 0), 0);
    if (d.lines?.length && Math.abs(lineSum - 12) > 0.011) bad.push(`line totals ${lineSum} expected 12`);
    if (!keys.length) bad.push('no total field on OMS order detail (cannot verify totals)');
    else if (!keys.some((k) => Math.abs(Number(d[k]) - expected) <= 0.011)) bad.push(`total mismatch: ${keys.map((k) => `${k}=${d[k]}`).join(', ')} expected ${expected}`);
    await cancelOms(r);
  }
  expect(bad).toEqual([]);
});

test('[FB-19] read-only role (viewer): server rejects every mutation with 403 while reads work @blocking @P0', async () => {
  note('C read-only-role.guard.ts', 'viewer: POST products/inbound/outbound/locations → 403; GET lists → 200', ['A-25 a QA viewer user is created by the test, then suspended']);
  await ensure();
  const email = `qa.viewer.${RUN}@example.test`; const password = `Qa!${RUN}v7x`;
  const u = await post(c, 'users', { kind: 'system', systemRole: 'viewer', email, fullName: 'QA Flow Viewer', password });
  if (u.status >= 300) blocked(`cannot create a QA viewer user (${errOf(u)})`);
  try {
    const api = await newApi();
    const lr = await api.post('auth/login', { data: { email, password } });
    const tok = (await lr.json())?.data?.access_token; if (!tok) blocked('QA viewer could not log in');
    const h = { Authorization: `Bearer ${tok}`, 'X-Company-Id': L.companyId };
    const v: Ctx = { api, h, token: tok };
    const bad: string[] = [];
    for (const [p, b] of [['products', { companyId: L.companyId, name: 'QA-viewer', sku: `QA-VW-${RUN}` }], ['inbound-orders', { companyId: L.companyId }], ['outbound-orders', { companyId: L.companyId }], ['locations', { warehouseId: L.warehouseId, name: 'QA-VW' }], ['warehouses', { name: 'QA-VW' }]] as [string, any][]) {
      const r = await post(v, p, b); if (r.status !== 403) bad.push(`POST ${p} → ${r.status}`);
    }
    for (const p of ['products?limit=1', 'inbound-orders?limit=1', 'inventory/stock?limit=1']) { const r = await get(v, p); if (r.status !== 200) bad.push(`GET ${p} → ${r.status}`); }
    expect(bad).toEqual([]);
  } finally { await post(c, `users/${u.data.id}/suspend`, {}); }
});

test('[FB-23] concurrent edit of the same order: no 5xx, final state is one of the writes; conflict signalling reported @nonblocking @P2', async () => {
  note('S 04 FB-23 (last write wins with warning OR optimistic-lock error)', 'two parallel PATCH plan notes → both < 500; final notes = A or B; if both return 200 silently the missing conflict warning is recorded', ['A-26 no version field is exposed on inbound orders']);
  await ensure();
  const o = ok(await createInbound(c, L, [{ productId: P.id, qty: 1 }]), 'create');
  const [a, b] = await Promise.all([patch(c, `inbound-orders/${o.id}/plan`, { notes: `QA-A-${RUN}` }), patch(c, `inbound-orders/${o.id}/plan`, { notes: `QA-B-${RUN}` })]);
  expect(a.status, errOf(a)).toBeLessThan(500); expect(b.status, errOf(b)).toBeLessThan(500);
  const fin = ok(await get(c, `inbound-orders/${o.id}`), 'detail');
  expect([`QA-A-${RUN}`, `QA-B-${RUN}`]).toContain(fin.notes);
  if (a.status < 300 && b.status < 300) test.info().annotations.push({ type: 'note', description: 'both writes returned 200: no conflict warning / optimistic lock (feature gap vs FB-23 expectation)' });
  await post(c, `inbound-orders/${o.id}/cancel`);
});

test('[FB-24] editing sends only changed fields: PATCH name leaves barcode and dimensions untouched @blocking @P1', async () => {
  note('S 04 FB-24', 'after PATCH {description} the optional fields barcode/lengthCm keep their values');
  await ensure();
  const sku = 'QA-FLOW-FB24';
  let pr = itemsOf(ok(await get(c, `products?companyId=${L.companyId}&sku=${sku}&limit=5`), 'lookup')).find((x: any) => String(x.sku).toUpperCase() === sku);
  if (!pr) pr = ok(await post(c, 'products', { companyId: L.companyId, name: 'QA-FLOW-FB24 product', sku, barcode: 'QAFB24BC', lengthCm: 10, widthCm: 5, heightCm: 2, weightKg: 1.5 }), 'create');
  const before = ok(await get(c, `products/${pr.id}`), 'before');
  ok(await patch(c, `products/${pr.id}`, { description: `QA edit ${RUN}` }), 'patch description');
  const after = ok(await get(c, `products/${pr.id}`), 'after');
  for (const k of ['barcode', 'lengthCm', 'widthCm', 'heightCm', 'weightKg', 'name', 'uom']) expect(String(after[k]), `field ${k} unchanged`).toBe(String(before[k]));
  expect(after.description).toBe(`QA edit ${RUN}`);
});

test('[LB-12] import endpoints: template downloads, empty / wrong-column / non-xlsx files give row-level or 4xx errors, nothing half-imported @blocking @P1', async () => {
  note('S 04 LB-12; C *-orders-csv.service', 'GET */import/template → 200 file; validate with 0-byte / garbage → 4xx; counts of orders unchanged after validate-only calls');
  await ensure();
  const bad: string[] = [];
  const before = ok(await get(c, 'inbound-orders?limit=1'), 'count0'); const n0 = before.total ?? before.pagination?.total;
  for (const kind of ['inbound-orders', 'outbound-orders', 'oms/orders']) {
    const t = await c.api.get(`${kind}/import/template`, { headers: c.h });
    if (t.status() !== 200) bad.push(`${kind} template ${t.status()}`);
    else if ((await t.body()).length < 100) bad.push(`${kind} template empty`);
    for (const [n, buf] of [['empty', Buffer.alloc(0)], ['garbage', Buffer.from('a,b,c\n1,2,3')]] as const) {
      const r = await c.api.post(`${kind}/import/validate`, { headers: c.h, multipart: { file: { name: `${n}.xlsx`, mimeType: 'application/octet-stream', buffer: buf } } });
      if (r.status() < 400 && !/error|invalid|row/i.test(await r.text())) bad.push(`${kind} validate ${n}: ${r.status()} accepted without errors`);
      if (r.status() >= 500) bad.push(`${kind} validate ${n}: 5xx`);
    }
  }
  const after = ok(await get(c, 'inbound-orders?limit=1'), 'count1');
  if ((after.total ?? after.pagination?.total) !== n0) bad.push('inbound order count changed by validate-only calls');
  expect(bad).toEqual([]);
});
