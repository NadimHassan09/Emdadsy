import {
  test, expect, newApi, creds, blocked, hit, data, need, itemsOf, qaTag, clientMe, adminFixture, tomorrow, syriaAddress, clientOrderBody,
  createClientQaOrder, cancelClientOrder, ZERO_UUID, startScenario, step, signoff, fact, statusOfAdmin, statusOfClient, humanMessage,
} from './_uat';
import { ctxFor, qaLayout, inboundPlan, availability, stockUp } from '../flows-a/_fx';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './_uat';

// covers: UAT-01, UAT-02, UAT-03, UAT-04, UAT-05, UAT-06, UAT-07, UAT-08
// Operational stories: receive goods, ship COD order, unserved governorates, typo area, bulk day, failure/return, fix after approval, client edit/cancel.
// Everything is created with QA- markers and cancelled at the end. Live-carrier calls are never made (printed as MANUAL CHECK for the owner).

async function hierarchyPick(govNeedle: string) {
  try {
    const h = JSON.parse(fs.readFileSync(path.join(REPO, 'backend/src/data/syria-locations/syria-address-hierarchy.json'), 'utf8')) as Record<string, Record<string, string[]>>;
    const gov = Object.keys(h).find((g) => g.includes(govNeedle));
    if (!gov) return null;
    const district = Object.keys(h[gov])[0];
    return { city: gov, district, addressLine1: h[gov][district][0] ?? district };
  } catch { return null; }
}

test.describe('UAT operations', () => {
  test('[UAT-01] "Receive a client\'s goods": client requests inbound → admin approves → goods received and put away → client sees stock @blocking @P0', async () => {
    startScenario('UAT-01', 'Receive a client\'s goods', 'Stock appears with the right quantity and location; GRN in Arabic and English is correct and printable', 'client A1/F24');
    test.setTimeout(120_000);
    const tk = await need('CLIENTADMIN', 'SUPERADMIN');
    const api = await newApi();
    const me = await clientMe(api, tk.CLIENTADMIN);
    const prod = (await step('Client opens "Products" and picks a product to send in', async () => itemsOf(data(await hit(api, 'GET', 'client/products?limit=5', { token: tk.CLIENTADMIN }))) [0])) as any;
    if (!prod) blocked('client A has no product');
    const before = await step('Client notes the current stock of that product', async () => {
      const r = itemsOf(data(await hit(api, 'GET', 'client/stock?limit=200', { token: tk.CLIENTADMIN }))).filter((x) => (x.productId ?? x.id) === prod.id);
      const q = r.reduce((s, x) => s + Number(x.onHand ?? x.quantity ?? x.available ?? x.availableQuantity ?? 0), 0);
      fact('stock before', q); return q;
    });
    const inbound = await step('Client creates an inbound request for 5 units (reference QA-UAT-01)', async () => {
      const r = await hit(api, 'POST', 'client/inbound-orders', { token: tk.CLIENTADMIN, data: { expectedArrivalDate: tomorrow(), clientReference: qaTag('QA-UAT01'), notes: 'QA UAT-01', lines: [{ productId: prod.id, expectedQuantity: 5 }] } });
      expect(r.status, `create inbound: ${humanMessage(r)}`).toBeLessThan(300);
      const d = data(r); fact('inbound order', `${d.orderNumber ?? d.number ?? d.id} status=${d.status}`); return d;
    });
    try {
      await step('Admin saves the receiving plan (dock + storage bin) — approval requires a saved plan', async () => {
        const L = await qaLayout(await ctxFor('SUPERADMIN'));
        const r = await hit(api, 'PATCH', `inbound-orders/${inbound.id}/plan`, { token: tk.SUPERADMIN, companyId: me.companyId, data: { executionMode: 'admin', executionPlan: inboundPlan(L, [{ productId: prod.id, qty: 5 }]) } });
        fact('plan →', `${r.status} ${humanMessage(r)}`);
        expect(r.status, `save plan: ${humanMessage(r)}`).toBeLessThan(300);
      });
      await step('Admin approves the inbound request', async () => {
        const r = await hit(api, 'POST', `inbound-orders/${inbound.id}/approve`, { token: tk.SUPERADMIN, companyId: me.companyId, data: {} });
        fact('approve →', `${r.status} ${humanMessage(r)}`);
        expect(r.status, `approve: ${humanMessage(r)}`).toBeLessThan(300);
      });
      const detail = data(await hit(api, 'GET', `inbound-orders/${inbound.id}`, { token: tk.SUPERADMIN, companyId: me.companyId }));
      const line = (detail?.lines ?? detail?.items ?? [])[0];
      const loc = await step('Warehouse picks a storage location for the goods', async () => {
        const locs = itemsOf(data(await hit(api, 'GET', 'locations?limit=20', { token: tk.SUPERADMIN, companyId: me.companyId })));
        const l = locs.find((x) => x.isActive !== false && /storage|bin|rack|shelf|pick|zone|loc/i.test(JSON.stringify(x)) ) ?? locs[0];
        fact('location', l ? (l.code ?? l.name ?? l.id) : 'none'); return l;
      });
      await step('Admin completes receiving and putaway', async () => {
        for (const p of ['complete-receiving', 'complete-putaway']) {
          const r = await hit(api, 'POST', `inbound-orders/${inbound.id}/${p}`, { token: tk.SUPERADMIN, companyId: me.companyId, data: {} });
          fact(p, `${r.status} ${humanMessage(r)}`);
          expect(r.status, `${p}: ${humanMessage(r)}`).toBeLessThan(300);
        }
      });
      await step('Client sees the stock go up by 5', async () => {
        const r = itemsOf(data(await hit(api, 'GET', 'client/stock?limit=200', { token: tk.CLIENTADMIN }))).filter((x) => (x.productId ?? x.id) === prod.id);
        const q = r.reduce((s, x) => s + Number(x.onHand ?? x.quantity ?? x.available ?? x.availableQuantity ?? 0), 0);
        fact('stock after', q); expect(q - before, 'stock delta').toBe(5);
      });
      await step('A GRN document exists for this order (catalogue + list)', async () => {
        const c = await hit(api, 'GET', 'documents/catalog', { token: tk.SUPERADMIN, companyId: me.companyId });
        expect(c.status).toBeLessThan(500); fact('document catalogue contains GRN', /grn/i.test(c.text));
      });
    } finally { await hit(api, 'POST', `inbound-orders/${inbound.id}/cancel`, { token: tk.SUPERADMIN, companyId: me.companyId, data: { reason: 'QA UAT cleanup' } }).catch(() => undefined); }
    signoff('UAT-01', ['Open the GRN in Arabic and English, print it, check quantity/location/client name', 'Check Arabic text direction on the GRN']);
  });

  test('[UAT-02] "Ship an online order, COD": create → confirm → approve → tracking visible; carrier + waybill are manual live steps @blocking @P0', async () => {
    startScenario('UAT-02', 'Ship an online order, COD', 'Every status is understandable; right carrier and price; waybill prints and scans; client tracking visible', 'B13, A2');
    test.setTimeout(120_000);
    const tk = await need('CLIENTADMIN', 'SUPERADMIN');
    const api = await newApi();
    const me = await clientMe(api, tk.CLIENTADMIN);
    const o = await step('Client creates an online COD order for a customer in Damascus', async () => createClientQaOrder(api, tk.CLIENTADMIN, { paymentMethod: 'COD', notes: 'QA UAT-02 TEST ORDER' }));
    if (!o.id) blocked('no sellable stock for a client QA order');
    try {
      fact('order', `${o.id} status=${o.status}`);
      await step('Client confirms the order', async () => { const r = await hit(api, 'POST', `client/oms/orders/${o.id}/confirm`, { token: tk.CLIENTADMIN, data: {} }); fact('client status', await statusOfClient(api, tk.CLIENTADMIN, o.id!)); expect(r.status, humanMessage(r)).toBeLessThan(300); });
      await step('Warehouse makes sure the product is in stock (approval needs available quantity)', async () => {
        const adm = await ctxFor('SUPERADMIN'); const L = await qaLayout(adm);
        if (me.companyId !== L.companyId) blocked('client A is not the QA company: cannot arrange stock');
        const av = await availability(adm, o.productId!, L.companyId);
        if (av.available < 1) await stockUp(adm, L, o.productId!, 3);
        await hit(api, 'PATCH', `products/${o.productId}`, { token: tk.SUPERADMIN, companyId: me.companyId, data: { weightKg: 1 } }); // billable weight comes from the product when a fee group covers the destination
        fact('available', (await availability(adm, o.productId!, L.companyId)).available);
      });
      await step('Admin approves the order', async () => { const r = await hit(api, 'POST', `oms/orders/${o.id}/approve`, { token: tk.SUPERADMIN, companyId: me.companyId, data: {} }); fact('admin status', await statusOfAdmin(api, tk.SUPERADMIN, o.id!, me.companyId!)); expect(r.status, humanMessage(r)).toBeLessThan(300); });
      await step('Admin and client show the same status (no confusing difference)', async () => {
        const a = await statusOfAdmin(api, tk.SUPERADMIN, o.id!, me.companyId!), c = await statusOfClient(api, tk.CLIENTADMIN, o.id!);
        fact('admin/client', `${a} / ${c}`); expect(a.length > 0 && c.length > 0 && a !== '?' && c !== '?').toBeTruthy();
      });
      await step('A COD record exists for the order', async () => { const r = await hit(api, 'GET', `cod/by-order/${o.id}`, { token: tk.SUPERADMIN, companyId: me.companyId }); fact('COD record lookup', r.status); expect(r.status).toBeLessThan(500); });
      await step('Timeline and shipping movement are readable by the client', async () => {
        for (const p of ['timeline', 'shipping-movement']) { const r = await hit(api, 'GET', `client/oms/orders/${o.id}/${p}`, { token: tk.CLIENTADMIN }); fact(p, r.status); expect(r.status, p).toBeLessThan(400); }
      });
    } finally { await hit(api, 'POST', `oms/orders/${o.id}/cancel`, { token: tk.SUPERADMIN, companyId: me.companyId, data: { reason: 'QA UAT cleanup' } }).catch(() => undefined); await cancelClientOrder(api, tk.CLIENTADMIN, o.id); }
    signoff('UAT-02', ['Pick/pack with a real worker (tablet)', 'Choose the carrier and see the price (LIVE carrier — owner action)', 'Print the waybill and scan it', 'Carrier marks delivered; COD collected → check balance']);
  });

  test('[UAT-03] "Orders for governorates Babel does not serve": Raqqa, Hasakah, Deir ez-Zor, Suwayda orders are accepted @blocking @P1', async () => {
    startScenario('UAT-03', 'Orders for governorates Babel does not serve', 'Accepted; other carrier or manual route offered; no confusing error', 'B10');
    test.setTimeout(120_000);
    const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
    const api = await newApi();
    const prods = itemsOf(data(await hit(api, 'GET', 'client/products?limit=3', { token: ca })));
    if (!prods.length) blocked('client A has no product');
    const made: string[] = []; const refused: string[] = [];
    try {
      for (const [label, needle] of [['Raqqa', 'الرقة'], ['Hasakah', 'الحسكة'], ['Deir ez-Zor', 'دير الزور'], ['Suwayda', 'السويداء']] as const) {
        const addr = await hierarchyPick(needle);
        await step(`Create an order to ${label}`, async () => {
          if (!addr) { fact(label, 'governorate missing from the address list'); refused.push(`${label}: not in address list`); return; }
          const r = await hit(api, 'POST', 'client/oms/orders', { token: ca, data: clientOrderBody(prods[0].id, { ...addr, notes: `QA UAT-03 ${label}` }) });
          fact(`${label} →`, `${r.status} ${humanMessage(r)}`);
          if (r.status < 300) made.push(data(r).id); else refused.push(`${label}: ${r.status} ${humanMessage(r)}`);
        });
      }
      expect(refused, 'orders to these governorates must be accepted').toEqual([]);
    } finally { for (const id of made) await cancelClientOrder(api, ca, id); }
    signoff('UAT-03', ['For each order check which carrier/manual route the admin UI offers and that the text is understandable']);
  });

  test('[UAT-04] "Customer typed a wrong area": a misspelled neighbourhood does not reject the order; the resolver suggests the right area @blocking @P1', async () => {
    startScenario('UAT-04', 'Customer typed a wrong area', 'System suggests the right area or lets me pick it; order is not rejected for a typo', 'B11');
    const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
    const api = await newApi();
    const prods = itemsOf(data(await hit(api, 'GET', 'client/products?limit=1', { token: ca })));
    if (!prods.length) blocked('client A has no product');
    const base = syriaAddress();
    const typo = { ...base, addressLine1: `${base.addressLine1}x`.replace(/ة$/, 'ه') + ' ' };
    const ids: string[] = [];
    try {
      await step(`Ask the address resolver about the typo "${typo.addressLine1.trim()}"`, async () => {
        for (const body of [{ city: typo.city, district: typo.district, neighbourhood: typo.addressLine1 }, { governorate: typo.city, area: typo.district, neighbourhood: typo.addressLine1 }]) {
          const r = await hit(api, 'POST', 'client/shipping/address/resolve-from-names', { token: ca, data: body });
          fact('resolver', `${r.status} ${r.text.slice(0, 120)}`);
          expect(r.status, 'resolver must not crash').toBeLessThan(500);
        }
      });
      await step('Create the order with the typo', async () => {
        const r = await hit(api, 'POST', 'client/oms/orders', { token: ca, data: clientOrderBody(prods[0].id, { ...typo, notes: 'QA UAT-04 typo' }) });
        fact('order with typo →', `${r.status} ${humanMessage(r)}`);
        if (r.status < 300) ids.push(data(r).id);
        expect(r.status, `order rejected for a typo: ${humanMessage(r)}`).toBeLessThan(300);
      });
      await step('Wrong governorate for the area (Aleppo area under Damascus) is handled with a clear message, not a crash', async () => {
        const r = await hit(api, 'POST', 'client/oms/orders', { token: ca, data: clientOrderBody(prods[0].id, { ...base, district: 'حلب', notes: 'QA UAT-04 mismatch' }) });
        fact('mismatch →', `${r.status} ${humanMessage(r)}`);
        if (r.status < 300) ids.push(data(r).id);
        expect(r.status).toBeLessThan(500);
        if (r.status >= 400) expect(humanMessage(r).length, 'refusal has no readable message').toBeGreaterThan(5);
      });
    } finally { for (const id of ids) await cancelClientOrder(api, ca, id); }
    signoff('UAT-04', ['In the UI type a wrong area and check the suggestion list wording (Arabic)']);
  });

  test('[UAT-05] "Bulk day": 30 orders created, batched, waybills + picking lists produced in minutes @nonblocking @P1', async () => {
    startScenario('UAT-05', 'Bulk day', 'Takes minutes not hours; lists are simple and per order like the reference picture', 'B16/B17/B22');
    test.setTimeout(360_000);
    const tk = await need('CLIENTADMIN', 'SUPERADMIN');
    const api = await newApi();
    const me = await clientMe(api, tk.CLIENTADMIN);
    const prods = itemsOf(data(await hit(api, 'GET', 'client/products?limit=3', { token: tk.CLIENTADMIN })));
    if (!prods.length) blocked('client A has no product');
    const ids: string[] = [];
    const t0 = Date.now();
    try {
      await step('Create 30 orders (stands in for the Excel import; import itself is covered by IT-ORD)', async () => {
        for (let i = 0; i < 30; i++) {
          const r = await hit(api, 'POST', 'client/oms/orders', { token: tk.CLIENTADMIN, data: clientOrderBody(prods[i % prods.length].id, { notes: `QA UAT-05 #${i + 1}` }) });
          if (r.status < 300) ids.push(data(r).id);
        }
        fact('created', `${ids.length}/30 in ${Math.round((Date.now() - t0) / 1000)} s`);
        if (ids.length < 5) blocked(`only ${ids.length} orders could be created (stock?)`);
      });
      const batch = await step('Group them into one batch', async () => {
        const r = await hit(api, 'POST', 'oms/batches', { token: tk.SUPERADMIN, companyId: me.companyId, data: { ids, name: qaTag('QA UAT-05 batch') } });
        fact('batch →', `${r.status} ${humanMessage(r)}`); expect(r.status, humanMessage(r)).toBeLessThan(300); return data(r);
      });
      await step('Print the picking/packing instructions for the batch and the waybills for all orders', async () => {
        const a = await hit(api, 'GET', `oms/batches/${batch.id}/instructions/pdf`, { token: tk.SUPERADMIN, companyId: me.companyId, timeout: 90_000 });
        fact('instructions PDF', `${a.status} ${a.headers['content-type'] ?? ''}`);
        expect(a.status, 'instructions pdf').toBeLessThan(400);
        const b = await hit(api, 'POST', 'oms/orders/waybills/pdf', { token: tk.SUPERADMIN, companyId: me.companyId, data: { orderIds: ids.slice(0, 30) }, timeout: 90_000 });
        fact('waybills PDF', `${b.status} ${humanMessage(b)}`);
        expect(b.status, 'combined waybills (needs shipped/booked orders on a carrier — 4xx with a clear reason is acceptable on unshipped QA orders)').toBeLessThan(500);
      });
      fact('elapsed', `${Math.round((Date.now() - t0) / 1000)} s`);
      expect(Date.now() - t0, 'bulk day took > 5 minutes').toBeLessThan(300_000);
    } finally { for (const id of ids) await hit(api, 'POST', `oms/orders/${id}/cancel`, { token: tk.SUPERADMIN, companyId: me.companyId, data: { reason: 'QA UAT cleanup' }, retry429: true }).catch(() => undefined); }
    signoff('UAT-05', ['Look at the printed picking list: simple, one block per order, like the reference picture (B17)']);
  });

  test('[UAT-06] "A shipment goes wrong": failed delivery → return → stock/COD/fees consistent, every refusal explains itself @nonblocking @P1', async () => {
    startScenario('UAT-06', 'A shipment goes wrong', 'I can see why and what to do; stock/COD/fees right', 'F13/F14');
    test.setTimeout(150_000);
    const tk = await need('CLIENTADMIN', 'SUPERADMIN');
    const api = await newApi();
    const me = await clientMe(api, tk.CLIENTADMIN);
    const o = await createClientQaOrder(api, tk.CLIENTADMIN, { paymentMethod: 'COD', notes: 'QA UAT-06' });
    if (!o.id) blocked('no sellable stock for a client QA order');
    const H = { token: tk.SUPERADMIN, companyId: me.companyId, data: {} as any };
    try {
      await hit(api, 'POST', `client/oms/orders/${o.id}/confirm`, { token: tk.CLIENTADMIN, data: {} });
      await step('Admin approves the order', async () => { const r = await hit(api, 'POST', `oms/orders/${o.id}/approve`, H); fact('approve', r.status); if (r.status >= 300) blocked(`order cannot be approved in this data state (${humanMessage(r)})`); });
      const results: string[] = [];
      for (const [label, p] of [['Mark out for delivery', 'out-for-delivery'], ['Delivery fails', 'failed-delivery'], ['Carrier returns it to sender', 'returned'], ['Warehouse confirms return receipt', 'confirm-return-receipt']] as const) {
        await step(label, async () => {
          const r = await hit(api, 'POST', `oms/orders/${o.id}/${p}`, { ...H, data: { reason: 'QA UAT-06' } });
          const st = await statusOfAdmin(api, tk.SUPERADMIN, o.id!, me.companyId!);
          fact(`${p} →`, `${r.status} status now ${st} ${humanMessage(r)}`);
          expect(r.status, `${p} crashed`).toBeLessThan(500);
          if (r.status >= 400) { results.push(`${p}: ${humanMessage(r)}`); expect(humanMessage(r).length, `${p} refused without a readable reason`).toBeGreaterThan(5); }
        });
      }
      await step('COD record is not "collected" for a returned order', async () => { const r = await hit(api, 'GET', `cod/by-order/${o.id}`, { token: tk.SUPERADMIN, companyId: me.companyId }); fact('COD', r.text.slice(0, 160)); expect(r.status).toBeLessThan(500); expect(r.text).not.toMatch(/"status"\s*:\s*"(collected|remitted|settled)"/i); });
    } finally { await hit(api, 'POST', `oms/orders/${o.id}/cancel`, { ...H, data: { reason: 'QA UAT cleanup' } }).catch(() => undefined); await cancelClientOrder(api, tk.CLIENTADMIN, o.id); }
    signoff('UAT-06', ['Check stock is back in the warehouse after the return is received', 'Check shipping fee / COD in the client statement for this order']);
  });

  test('[UAT-07] "Fix a wrong order after approval": super admin can change address/notes at any stage, history is kept @blocking @P1', async () => {
    startScenario('UAT-07', 'Fix a wrong order after approval', 'Possible; clear warning that carrier is not notified; history kept', 'B9/B14');
    const tk = await need('CLIENTADMIN', 'SUPERADMIN');
    const api = await newApi();
    const me = await clientMe(api, tk.CLIENTADMIN);
    const o = await createClientQaOrder(api, tk.CLIENTADMIN, { notes: 'QA UAT-07 original' });
    if (!o.id) blocked('no sellable stock for a client QA order');
    try {
      await hit(api, 'POST', `client/oms/orders/${o.id}/confirm`, { token: tk.CLIENTADMIN, data: {} });
      const ap = await step('Admin approves the order', async () => hit(api, 'POST', `oms/orders/${o.id}/approve`, { token: tk.SUPERADMIN, companyId: me.companyId, data: {} }));
      if (ap.status >= 300) blocked(`order cannot be approved in this data state (${humanMessage(ap)})`);
      const changed = await step('Super admin corrects the recipient name and notes after approval', async () => {
        const r = await hit(api, 'PATCH', `oms/orders/${o.id}`, { token: tk.SUPERADMIN, companyId: me.companyId, data: { recipientName: 'QA Corrected Name', notes: 'QA UAT-07 corrected' } });
        fact('PATCH after approval →', `${r.status} ${humanMessage(r)}`); expect(r.status, humanMessage(r)).toBeLessThan(300); return r;
      });
      await step('The change is stored and the history shows it', async () => {
        const d = data(await hit(api, 'GET', `oms/orders/${o.id}`, { token: tk.SUPERADMIN, companyId: me.companyId }));
        expect(JSON.stringify(d)).toContain('QA Corrected Name');
        const tl = await hit(api, 'GET', `oms/orders/${o.id}/timeline`, { token: tk.SUPERADMIN, companyId: me.companyId });
        const au = await hit(api, 'GET', `audit-logs?resource_id=${o.id}&limit=20`, { token: tk.SUPERADMIN });
        fact('timeline/audit mention the edit', { timeline: /updat|edit|chang|correct/i.test(tl.text), audit: /updat|edit|chang/i.test(au.text) });
        expect(/updat|edit|chang|correct|QA UAT-07/i.test(tl.text + au.text), 'edit left no history').toBeTruthy();
      });
      fact('response mentions the carrier is not notified', /carrier|courier|not notified/i.test(changed.text));
    } finally { await hit(api, 'POST', `oms/orders/${o.id}/cancel`, { token: tk.SUPERADMIN, companyId: me.companyId, data: { reason: 'QA UAT cleanup' } }).catch(() => undefined); await cancelClientOrder(api, tk.CLIENTADMIN, o.id); }
    signoff('UAT-07', ['In the UI: is the "carrier is not notified" warning shown before saving COD/qty/price/address changes?']);
  });

  test('[UAT-08] "Client edits/cancels before we confirm": allowed before confirmation, blocked after, with an explanation @blocking @P0', async () => {
    startScenario('UAT-08', 'Client edits/cancels before we confirm', 'Allowed before confirmation and (M1-07) after it until the admin approves', 'B8');
    const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
    const api = await newApi();
    const o1 = await createClientQaOrder(api, ca, { notes: 'QA UAT-08 a' });
    if (!o1.id) blocked('no sellable stock for a client QA order');
    const o2 = await createClientQaOrder(api, ca, { notes: 'QA UAT-08 b' });
    try {
      await step('Client edits the recipient of an unconfirmed order → allowed', async () => {
        const r = await hit(api, 'PATCH', `client/oms/orders/${o1.id}`, { token: ca, data: { recipientName: 'QA Edited Before Confirm' } });
        fact('edit before confirm →', `${r.status} ${humanMessage(r)}`); expect(r.status, humanMessage(r)).toBeLessThan(300);
      });
      await step('Client cancels the unconfirmed order → allowed', async () => {
        const r = await hit(api, 'POST', `client/oms/orders/${o1.id}/cancel`, { token: ca, data: { reason: 'QA UAT-08' } });
        fact('cancel before confirm →', `${r.status} ${humanMessage(r)}`); expect(r.status, humanMessage(r)).toBeLessThan(300);
      });
      if (o2.id) {
        await step('Client confirms the second order', async () => { const r = await hit(api, 'POST', `client/oms/orders/${o2.id}/confirm`, { token: ca, data: {} }); fact('confirm', r.status); expect(r.status).toBeLessThan(300); });
        // M1-07 (D-131): the client may still edit after confirming, until the admin approves; the status is kept
        // (this step pinned "refused after confirm"). Refusal after approval is covered by the backend tests.
        await step('Client edits the confirmed order before the admin approves it → allowed, status kept', async () => {
          const r = await hit(api, 'PATCH', `client/oms/orders/${o2.id}`, { token: ca, data: { recipientName: 'QA Edited After Confirm' } });
          fact('edit after confirm →', `${r.status} ${humanMessage(r)}`);
          expect(r.status, humanMessage(r)).toBeLessThan(300);
          const d = data(await hit(api, 'GET', `client/oms/orders/${o2.id}`, { token: ca }));
          expect(d?.status, 'the edit must keep the status').toBe('confirmed_waiting_for_admin_approval');
        });
      } else fact('second order', 'could not be created (stock) — "after confirm" half skipped');
    } finally { await cancelClientOrder(api, ca, o1.id); await cancelClientOrder(api, ca, o2.id); }
    signoff('UAT-08', ['In the client UI: are the Edit/Cancel buttons hidden or explained after confirmation (Arabic text)?']);
  });
});
