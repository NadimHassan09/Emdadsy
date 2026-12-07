#!/usr/bin/env node
// Builds a realistic client account on the THROWAWAY stack (never staging or production):
// a Damascus perfume and soap shop with its billing plan (subscription, per-order fees, COD fee),
// real-looking products received into stock, our shipping fee groups, and the five carrier connections
// pointed at the fake carrier server. Idempotent enough to re-run: it reuses what it finds by name.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { call, fake, list, setCompany, today } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '..', '.state', 'corpus.json');
const WAREHOUSE_ID = '00000000-0000-4000-8000-000000000010';
const STORAGE_LOCATION_ID = '00000000-0000-4000-8000-000000000021';
const WEBHOOK_BASE = process.env.WEBHOOK_PUBLIC_BASE || 'https://wms.emdad-logistics.example';

const COMPANY = {
  name: 'دار الياسمين للعطور',
  tradeName: 'Dar Al Yasmin Perfumes',
  contactEmail: 'orders@daralyasmin.example',
  country: 'Syria',
  city: 'Damascus',
  contactPhone: '+963 944 318 270',
  address: 'دمشق - الحميدية - سوق البزورية، محل 14',
  notes: 'Perfumes, oud, incense and Aleppo laurel soap. Ships COD across Syria.',
  plan: {
    cycleLengthDays: 30,
    fixedSubscriptionFee: 45,
    codFeePercent: 2.5,
    autoRenew: true,
    rules: {
      inbound: { baseWeightKg: 20, baseUnits: 50, basePrice: 5, weightStepKg: 10, weightStepPrice: 1, unitStep: 25, unitStepPrice: 1 },
      outbound: { baseWeightKg: 1, baseUnits: 2, basePrice: 1.5, weightStepKg: 1, weightStepPrice: 0.5, unitStep: 1, unitStepPrice: 0.25 },
      oms: { baseWeightKg: 1, baseUnits: 2, basePrice: 1.5, weightStepKg: 1, weightStepPrice: 0.5, unitStep: 1, unitStepPrice: 0.25 },
    },
  },
};

// name, sku, weight kg, L x W x H cm, units to receive
const PRODUCTS = [
  ['عطر عود ملكي 100 مل', 'DY-OUD-100', 0.45, [9, 9, 16], 120],
  ['عطر مسك الطهارة 50 مل', 'DY-MSK-050', 0.25, [7, 7, 12], 200],
  ['دهن عود هندي 3 مل', 'DY-DHN-003', 0.05, [4, 4, 8], 150],
  ['بخور عود كمبودي 50 غ', 'DY-BKH-050', 0.15, [10, 10, 5], 180],
  ['معطر مفارش ياسمين دمشقي 250 مل', 'DY-MFR-250', 0.35, [7, 7, 22], 90],
  ['صابون غار حلبي 6 قطع', 'DY-SOP-006', 1.1, [20, 14, 7], 80],
  ['كريم مرطب بزيت الزيتون 200 مل', 'DY-CRM-200', 0.3, [8, 8, 11], 110],
  ['طقم هدايا عطور 3 قطع', 'DY-GFT-003', 1.2, [26, 20, 9], 40],
];

// Our shipping fee (what we charge the client), USD (the app charges shipping in USD only), per group of destinations.
const FEE_GROUPS = [
  { nameAr: 'دمشق', nameEn: 'Damascus', areaCategory: 'region', baseRate: 1.5, locations: [{ level: 'governorate', governorate: 'دمشق' }] },
  { nameAr: 'ريف دمشق', nameEn: 'Rif Dimashq', areaCategory: 'rural', baseRate: 2, locations: [{ level: 'governorate', governorate: 'ريف دمشق' }] },
  { nameAr: 'المحافظات الوسطى والشمالية', nameEn: 'Central and north', areaCategory: 'region', baseRate: 2.5, locations: ['حلب', 'حمص', 'حماة'].map((g) => ({ level: 'governorate', governorate: g })) },
  { nameAr: 'الساحل', nameEn: 'Coast', areaCategory: 'region', baseRate: 2.75, locations: ['اللاذقية', 'طرطوس'].map((g) => ({ level: 'governorate', governorate: g })) },
];

const CARRIERS = [
  { code: 'BABEL_EXPRESS', username: 'emdad.reseller', password: 'Babel-Fake-2026', webhook: true },
  { code: 'SENA_EXPRESS', username: 'sena_mk_7Qd2Lx9VbR4pT1zW8nE3', password: '', secret: 'sena_whsec_Rk2Vq9Xb4Lp7Tn1Zs6Wd3Hm8', dashboard: 'sena' },
  { code: 'SILA_SY', username: 'sila_live_4f8K2mQx7RtB9vLc3NpZ6wYd1HsJ0aEu', password: '', webhook: true },
  { code: 'FATIH_CARGO', username: 'fck_live_Hn3Wq8Zr5Tb2Ym7Kp4Vd', password: '', secret: `whsec_${Buffer.from('fatih-dashboard-signing-key-2026-emdad').toString('base64')}`, dashboard: 'fatih' },
  { code: 'DELIVERY_JOUD', username: 'emdad.wh@joud', password: 'Joud-Fake-2026' },
];

const log = (...a) => console.log('•', ...a);

async function ensureCompany() {
  const found = list(await call('GET', `/companies?search=${encodeURIComponent(COMPANY.tradeName)}`, undefined, { company: null }));
  const hit = found.find((c) => c.name === COMPANY.name || c.tradeName === COMPANY.tradeName);
  if (hit) return hit;
  return call('POST', '/companies', COMPANY, { company: null });
}

async function docks() {
  const ids = {};
  for (const type of ['input', 'packing', 'output']) {
    const found = list(await call('GET', `/locations/lookup?warehouseId=${WAREHOUSE_ID}&type=${type}&status=active&limit=1`));
    ids[type] = found[0]?.id ?? (await call('POST', '/locations', { warehouseId: WAREHOUSE_ID, name: `Dock ${type}`, type, barcode: `DOCK-${type.toUpperCase()}` })).id;
  }
  return ids;
}

async function main() {
  const company = await ensureCompany();
  setCompany(company.id);
  log('client', company.name, company.id);

  const existing = list(await call('GET', `/products?companyId=${company.id}&limit=100`));
  const { input } = await docks();
  const products = [];
  for (const [name, sku, weightKg, [lengthCm, widthCm, heightCm], qty] of PRODUCTS) {
    let p = existing.find((x) => x.sku === sku || x.name === name);
    if (!p) {
      p = await call('POST', '/products', { companyId: company.id, name, sku, weightKg, lengthCm, widthCm, heightCm });
      const inbound = await call('POST', '/inbound-orders', {
        companyId: company.id,
        expectedArrivalDate: today(),
        executionMode: 'admin',
        executionPlan: { warehouseId: WAREHOUSE_ID, receivingDockId: input, lines: [{ productId: p.id, expectedQty: qty, putaway: [{ locationId: STORAGE_LOCATION_ID, qty }] }] },
        lines: [{ productId: p.id, expectedQuantity: qty }],
      });
      await call('POST', `/inbound-orders/${inbound.id}/approve`, {});
      await call('POST', `/inbound-orders/${inbound.id}/complete-receiving`, {});
      await call('POST', `/inbound-orders/${inbound.id}/complete-putaway`, {});
      log('product + stock', sku, qty);
    }
    products.push({ id: p.id, sku: p.sku ?? sku, name, weightKg });
  }

  // Our shipping fee settings and groups.
  const fee = await call('GET', '/shipping/fee-rates', undefined, { allowFail: true });
  if (fee.ok) {
    await call('PUT', '/shipping/fee-rates/settings', { currency: 'USD', baseWeightKg: 1, incrementKg: 1, incrementCharge: 0.25, externalPerKg: null, externalCurrency: null }, { allowFail: true }).then((r) => log('fee settings', r.ok ? 'saved' : `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`));
    const groups = list(fee.data?.groups ?? fee.data);
    for (const g of FEE_GROUPS) {
      const had = groups.find((x) => x.nameAr === g.nameAr);
      const r = had
        ? await call('PUT', `/shipping/fee-rates/groups/${had.id}`, { ...g, reassign: true }, { allowFail: true })
        : await call('POST', '/shipping/fee-rates/groups', { ...g, reassign: true }, { allowFail: true });
      log('fee group', g.nameEn, r.ok ? (had ? 'updated' : 'created') : `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
    }
  } else log('fee rates', fee.status, JSON.stringify(fee.json).slice(0, 200));

  // USD to SYP rate staff enter on Shipping Companies (needed to collect a USD order's COD in pounds).
  const fx = await call('PUT', '/shipping/fx', { mode: 'manual', manualRate: 11500 }, { allowFail: true });
  log('USD/SYP rate', fx.ok ? '11500' : `${fx.status} ${JSON.stringify(fx.json).slice(0, 200)}`);

  // Where carriers pick up: our warehouse (saved once by a super admin on Shipping Companies).
  const origin = await call('PUT', '/shipping/origin-address', { contactName: 'مستودع إمداد اللوجستية', phone: '+963944000111', city: 'دمشق', district: 'دمشق', street: 'القدم، المنطقة الصناعية، مستودع 3', lat: 33.4705, lng: 36.2829 }, { allowFail: true });
  log('pickup address', origin.ok ? 'saved' : `${origin.status} ${JSON.stringify(origin.json).slice(0, 200)}`);

  // Carrier connections, all pointed at the fake server by the stack's env.
  for (const c of CARRIERS) {
    const r = await call('POST', `/shipping/providers/${c.code}/connect`, { username: c.username, password: c.password || undefined }, { allowFail: true });
    log('connect', c.code, r.ok ? JSON.stringify(r.data).slice(0, 160) : `${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
    if (c.webhook) {
      const w = await call('POST', `/shipping/providers/${c.code}/register-webhook`, { webhookUrl: `${WEBHOOK_BASE}/api/shipping/webhooks/${c.code}` }, { allowFail: true });
      log('  webhook', c.code, JSON.stringify(w.data ?? w.json).slice(0, 300));
    }
    if (c.secret) {
      const w = await call('POST', `/shipping/providers/${c.code}/register-webhook`, { webhookUrl: `${WEBHOOK_BASE}/api/shipping/webhooks/${c.code}`, secret: c.secret }, { allowFail: true });
      log('  secret', c.code, JSON.stringify(w.data ?? w.json).slice(0, 200));
      await fake('POST', `/_control/${c.dashboard}/webhook`, { url: `${WEBHOOK_BASE}/api/shipping/webhooks/${c.code}`, secret: c.secret });
    }
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ companyId: company.id, products }, null, 2));
  log('saved', OUT);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
