#!/usr/bin/env node
// Realistic COD orders for Dar Al Yasmin, each taken through the warehouse flow and handed to a carrier
// with the same calls the admin portal makes (quote, save shipping details, Send Shipment, dispatch).
// Usage: node orders.mjs [CARRIER_CODE ...]   (default: all five). Results: .state/orders.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { call, setCompany, today } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(here, '..', '.state');
const corpus = JSON.parse(fs.readFileSync(path.join(STATE, 'corpus.json'), 'utf8'));
setCompany(corpus.companyId);
const P = Object.fromEntries(corpus.products.map((p) => [p.sku, p]));

// Customers: name, phone, governorate, city/region, neighbourhood, street, lines [sku, qty, unit USD]
const ORDERS = {
  BABEL_EXPRESS: [
    ['رنا الحلبي', '+963944512873', 'دمشق', 'دمشق', 'المالكي', 'شارع عبد المنعم رياض، بناء 7، طابق 3', [['DY-OUD-100', 1, 28], ['DY-DHN-003', 2, 9]]],
    ['محمد خير السمان', '+963933407116', 'دمشق', 'دمشق', 'باب توما', 'حارة الياسمين، قرب كنيسة الزيتون', [['DY-SOP-006', 2, 12]]],
    ['لمى عيسى', '+963955880214', 'حلب', 'مدينة حلب', 'الأشرفية', 'شارع الملك فيصل، بناء الصباغ، ط 2', [['DY-GFT-003', 1, 35]]],
    ['باسل قدور', '+963988123450', 'حمص', 'مدينة حمص', 'الانشاءات', 'شارع الحضارة، جانب صيدلية الشفاء', [['DY-MSK-050', 3, 7], ['DY-BKH-050', 1, 6]]],
    ['هبة الشامي', '+963947661902', 'ريف دمشق', 'جرمانا', 'جرمانا', 'ساحة الرئيس، بناء 22، ط 4', [['DY-MFR-250', 2, 8], ['DY-CRM-200', 1, 6.5]]],
  ],
  SENA_EXPRESS: [
    ['سارة دياب', '+963933218845', 'دمشق', 'دمشق', 'القصاع', 'شارع القصاع الرئيسي، بناء الخوري، ط 1', [['DY-MSK-050', 2, 7]]],
    ['عمر نحاس', '+963944908331', 'حلب', 'مدينة حلب', 'الأشرفية', 'دوار الأشرفية، بناء 3', [['DY-OUD-100', 1, 28]]],
    ['ديما رستم', '+963958771023', 'حمص', 'مدينة حمص', 'البغطاسية', 'شارع الدبلان، فوق مكتبة الأمل', [['DY-SOP-006', 1, 12], ['DY-CRM-200', 2, 6.5]]],
  ],
  SILA_SY: [
    ['أحمد العلي', '+963944123456', 'دمشق', 'دمشق', 'مزة جبل', 'شارع الفيلات، بناء 12', [['DY-DHN-003', 3, 9]]],
    ['نور الهدى حسن', '+963936550417', 'اللاذقية', 'مدينة اللاذقية', 'الصليبة', 'شارع بغداد، قرب جامع الصليبة', [['DY-GFT-003', 1, 35]]],
    ['كنان زيدان', '+963957002318', 'حمص', 'مدينة حمص', 'الانشاءات', 'شارع البرازيل، بناء 9', [['DY-BKH-050', 4, 6]]],
  ],
  FATIH_CARGO: [
    ['ريم خليل', '+963945337720', 'دمشق', 'دمشق', 'أبو رمانة', 'شارع الجلاء، بناء الحكيم، ط 5', [['DY-OUD-100', 2, 28]]],
    ['طارق منصور', '+963932604189', 'حلب', 'مدينة حلب', 'الأشرفية', 'شارع النيل، بناء 18', [['DY-MFR-250', 3, 8]]],
    ['جود الأحمد', '+963956218874', 'اللاذقية', 'مدينة اللاذقية', 'الصليبة', 'سوق الصليبة، محل الأمانة', [['DY-SOP-006', 3, 12]]],
  ],
  DELIVERY_JOUD: [
    ['يارا مراد', '+963944770135', 'دمشق', 'دمشق', 'المالكي', 'شارع أبو رمانة الفرعي، بناء 4', [['DY-CRM-200', 2, 6.5], ['DY-MSK-050', 1, 7]]],
    ['فراس الجندي', '+963933128460', 'ريف دمشق', 'جرمانا', 'جرمانا', 'شارع الخضر، قرب مدرسة الشهيد', [['DY-OUD-100', 1, 28]]],
  ],
};

async function orderFlow(provider, [name, phone, gov, region, hood, street, lines]) {
  const steps = [];
  const step = (s, extra) => steps.push(extra ? `${s}: ${extra}` : s);
  const order = await call('POST', '/oms/orders', {
    companyId: corpus.companyId,
    requiredShipDate: today(),
    recipientName: name,
    recipientPhone: phone,
    shippingPhoneCountry: 'SY',
    city: gov,
    district: region,
    addressLine1: hood,
    addressLine2: street,
    paymentMethod: 'COD',
    currency: 'USD',
    lines: lines.map(([sku, qty, price]) => ({ productId: P[sku].id, requestedQuantity: qty, unitPrice: price })),
  });
  const res = { provider, orderId: order.id, orderNumber: order.orderNumber, recipient: name, destination: `${gov} / ${region} / ${hood}`, steps };
  try {
    await call('POST', `/oms/orders/${order.id}/confirm`);
    const approved = await call('POST', `/oms/orders/${order.id}/approve`, {});
    const outboundId = approved?.outboundOrderId ?? (await call('GET', `/oms/orders/${order.id}`)).outboundOrderId;
    res.outboundId = outboundId;
    const ob = `/outbound-orders/${outboundId}`;
    await call('POST', `${ob}/approve`, {});
    await call('POST', `${ob}/complete-picking`, {});
    await call('POST', `${ob}/complete-packing`, {});
    await call('POST', `${ob}/select-shipping-method`, { shippingMethod: 'carrier', shippingProviderCode: provider });
    step('warehouse flow done');
    await ship(provider, res, ob, [name, phone, gov, region, hood, street, lines], step);
  } catch (e) {
    step('ERROR', e.message.slice(0, 500));
  }
  return res;
}

async function ship(provider, res, ob, [name, phone, gov, region, hood, street, lines], step) {
  {

    const weight = lines.reduce((s, [sku, q]) => s + P[sku].weightKg * q, 0);
    const cod = lines.reduce((s, [, q, pr]) => s + q * pr, 0);
    const payer = provider === 'BABEL_EXPRESS' ? 'reseller' : 'sender';
    // SENA collects COD in Syrian pounds only (live account evidence): staff pick SYP collection for it.
    const collect = provider === 'SENA_EXPRESS' ? 'SYP_NEW' : 'USD';
    const rates = await call('POST', '/shipping/rates', {
      packageType: 'box', weightKg: Number(weight.toFixed(2)), deliveryType: 'address', pickupType: 'address',
      codAmount: cod, parts: [{ weight: Number(Math.max(0.1, weight).toFixed(2)) }], governorate: gov, city: region, neighborhood: hood,
      currency: collect, collectionMode: 'explicit', payer, providerCode: provider, includeAllDeliveryTypes: true,
    }, { allowFail: true });
    const opts = (rates.data?.quotes ?? rates.data?.rates ?? rates.data?.options ?? (Array.isArray(rates.data) ? rates.data : [])).filter((q) => (q.carrierId ?? q.providerCode ?? provider) === provider && q.available !== false);
    // Home delivery first (what staff choose for COD), the carrier's hub only when home is not offered.
    const pick = opts.find((q) => q.deliveryType === 'address') || opts[0] || null;
    step('quote', rates.ok ? (pick ? `${pick.serviceId} ${pick.price} ${pick.currency}` : `no option: ${JSON.stringify(rates.data).slice(0, 300)}`) : `${rates.status} ${JSON.stringify(rates.json).slice(0, 300)}`);
    res.quote = pick;

    const product = (sku) => P[sku];
    const save = await call('PATCH', `${ob}/shipping-details`, {
      shippingMethod: 'carrier', shippingProviderCode: provider, shippingServiceId: pick?.serviceId ?? null,
      shippingPackageType: 'box', shippingContents: lines.map(([sku, q]) => `${product(sku).name} x${q}`).join('، '),
      shippingDeliveryType: pick?.deliveryType ?? 'address', shippingPickupType: 'address', shippingPayer: payer,
      shippingWeightKg: Number(weight.toFixed(2)), shippingVolumeCbm: 0.004,
      shippingPackages: [{ lines: lines.map(([sku, q]) => ({ productId: P[sku].id, quantity: q })), lengthCm: 30, widthCm: 20, heightCm: 15 }],
      city: gov, district: region, addressLine1: hood, addressLine2: street, codCollectionCurrency: collect,
      ...(pick ? { shippingQuotedPrice: Number(pick.price), shippingQuotedCurrency: pick.currency } : {}),
    }, { allowFail: true });
    step('save details', save.ok ? 'ok' : `${save.status} ${JSON.stringify(save.json).slice(0, 300)}`);
    if (!save.ok) return res;

    const now = new Date();
    const send = await call('POST', `${ob}/shipping-details/send`, pick ? {
      quoteFingerprint: {
        providerCode: provider, serviceId: pick.serviceId, currency: pick.currency, amount: Number(pick.price),
        deliveryType: pick.deliveryType ?? 'address', packageType: 'box', weightKg: Number(weight.toFixed(2)),
        destinationKey: `${gov}|${region}|${hood}`, partsKey: '', quotedAt: now.toISOString(), expiresAt: new Date(+now + 10 * 60000).toISOString(),
      },
    } : {}, { allowFail: true });
    step('send to carrier', send.ok ? 'ok' : `${send.status} ${JSON.stringify(send.json).slice(0, 400)}`);
    if (!send.ok) return res;
    const detail = await call('GET', ob);
    res.awb = detail.trackingNumber ?? detail.carrierShipment?.externalAwb ?? detail.carrierShipments?.[0]?.externalAwb ?? null;
    step('awb', res.awb);
    const csd = await call('POST', `${ob}/complete-shipping-details`, {}, { allowFail: true });
    step('complete shipping details', csd.ok ? 'ok' : `${csd.status} ${JSON.stringify(csd.json).slice(0, 300)}`);
    const disp = await call('POST', `${ob}/complete-dispatch`, {}, { allowFail: true });
    step('dispatch', disp.ok ? 'ok' : `${disp.status} ${JSON.stringify(disp.json).slice(0, 300)}`);
  }
}

const file = path.join(STATE, 'orders.json');
const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
if (process.argv[2] === '--resume') {
  // Orders created earlier that never reached the carrier: continue from shipping method.
  for (const r of prev.filter((x) => !x.awb && x.outboundId)) {
    const spec = ORDERS[r.provider].find((o) => o[0] === r.recipient);
    r.steps = [];
    const step = (s, extra) => r.steps.push(extra ? `${s}: ${extra}` : s);
    try {
      const ob = `/outbound-orders/${r.outboundId}`;
      await call('POST', `${ob}/select-shipping-method`, { shippingMethod: 'carrier', shippingProviderCode: r.provider }, { allowFail: true });
      await ship(r.provider, r, ob, spec, step);
    } catch (e) { step('ERROR', e.message.slice(0, 500)); }
    console.log(`\n${r.provider} ${r.orderNumber} (resumed) → ${r.destination}\n  ${r.steps.join('\n  ')}`);
  }
  fs.writeFileSync(file, JSON.stringify(prev, null, 2));
  process.exit(0);
}
const only = process.argv.slice(2);
const out = [];
for (const [provider, orders] of Object.entries(ORDERS)) {
  if (only.length && !only.includes(provider)) continue;
  for (const o of orders) {
    const r = await orderFlow(provider, o);
    out.push(r);
    console.log(`\n${provider} ${r.orderNumber} → ${r.destination}\n  ${r.steps.join('\n  ')}`);
  }
}
fs.writeFileSync(file, JSON.stringify([...prev, ...out], null, 2));
