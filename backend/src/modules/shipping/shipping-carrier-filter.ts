import type { Prisma } from '@prisma/client';

import {
  BABEL_EXPRESS_CODE,
  DELIVERY_JOUD_CODE,
  FATIH_CARGO_CODE,
  MANUAL_SHIPPING_CODE,
  SENA_EXPRESS_CODE,
  SILA_SY_CODE,
} from './shipping.constants';
import { KNOWN_COURIERS, listKnownCouriers, normalizeCourierDisplayName } from './shipping-carrier-resolver';
import { ACTIVE_CARRIER_SHIPMENT_WHERE } from './shipping-lifecycle.util';

/**
 * OMS list "Carrier" filter: EXACT matching on the order's carrier identity.
 *
 * Effective provider code of an order =
 *   1. the provider of its live carrier shipment (not superseded, not failed), else
 *   2. oms.shippingProviderCode, else
 *   3. outboundOrder.shippingProviderCode (only when the OMS order has none).
 *
 * Values: `provider:<CODE>`, `sila:<courierId>`, `manual`, `none`. Old saved values (carrier names such
 * as "Babel Express" or "ترابط") are mapped to those; anything unknown falls back to a text match on
 * the stored carrier name only (never on provider codes), so it can not pull in other carriers.
 */
export type CarrierFilterSpec =
  | { kind: 'provider'; code: string }
  | { kind: 'sila'; courierId: string }
  | { kind: 'manual' }
  | { kind: 'none' }
  | { kind: 'any_of'; specs: CarrierFilterSpec[] }
  | { kind: 'text'; text: string };

const COURIER_ID = /^[0-9a-f][0-9a-f-]{7,63}$/i;
const PROVIDER_CODE = /^[A-Z][A-Z0-9_]{1,63}$/;

/** Legacy courier names that are also direct providers (so the old filter keeps its coverage). */
const COURIER_NAME_TO_PROVIDER: Record<string, string> = {
  'ديليفرو جود': DELIVERY_JOUD_CODE,
  'الفاتح (Fatih Cargo)': FATIH_CARGO_CODE,
};

export function parseCarrierFilter(raw: string): CarrierFilterSpec | null {
  const t = (raw ?? '').trim();
  if (!t) return null;
  const lower = t.toLowerCase();

  if (lower === 'manual') return { kind: 'manual' };
  if (lower === 'none') return { kind: 'none' };

  if (lower.startsWith('provider:')) {
    const code = t.slice('provider:'.length).trim().toUpperCase();
    if (code === MANUAL_SHIPPING_CODE) return { kind: 'manual' };
    if (PROVIDER_CODE.test(code)) return { kind: 'provider', code };
    return { kind: 'text', text: t };
  }
  if (lower.startsWith('sila:')) {
    const courierId = lower.slice('sila:'.length).trim();
    if (COURIER_ID.test(courierId)) return { kind: 'sila', courierId };
    return { kind: 'text', text: t };
  }

  // ---- legacy values (names / free text) ----
  if (lower.includes('babel') || t.includes('بابل')) return { kind: 'provider', code: BABEL_EXPRESS_CODE };
  if (lower.includes('sena') || t.includes('سينا')) return { kind: 'provider', code: SENA_EXPRESS_CODE };
  if (lower === 'sila' || lower === 'sila-sy' || t.includes('صلة')) {
    return { kind: 'provider', code: SILA_SY_CODE };
  }
  const known = normalizeCourierDisplayName(t);
  for (const [uuid, name] of Object.entries(KNOWN_COURIERS)) {
    if (name === known) {
      const specs: CarrierFilterSpec[] = [{ kind: 'sila', courierId: uuid }];
      const direct = COURIER_NAME_TO_PROVIDER[name];
      if (direct) specs.push({ kind: 'provider', code: direct });
      return specs.length === 1 ? specs[0] : { kind: 'any_of', specs };
    }
  }
  return { kind: 'text', text: t };
}

const emptyText = (field: string): Prisma.OmsOrderWhereInput => ({
  OR: [{ [field]: null }, { [field]: '' }] as Prisma.OmsOrderWhereInput[],
});

/** Exact code match, ignoring case only (old rows store e.g. "manual"). Never a partial match. */
const codeEq = (code: string) => ({ equals: code, mode: 'insensitive' as const });

const ACTIVE_SHIPMENT: Prisma.CarrierShipmentWhereInput = {
  ...ACTIVE_CARRIER_SHIPMENT_WHERE,
} as Prisma.CarrierShipmentWhereInput;

/** No live carrier shipment (or no outbound order at all). */
function noActiveShipment(): Prisma.OmsOrderWhereInput {
  return {
    OR: [{ outboundOrderId: null }, { outboundOrder: { carrierShipments: { none: ACTIVE_SHIPMENT } } }],
  };
}

function orderCodeIs(code: string): Prisma.OmsOrderWhereInput {
  return {
    OR: [
      { shippingProviderCode: codeEq(code) },
      {
        AND: [
          {
            OR: [{ shippingProviderCode: null }, { shippingProviderCode: '' }],
          },
          { outboundOrder: { shippingProviderCode: codeEq(code) } },
        ],
      },
    ],
  };
}

function effectiveProviderIs(code: string): Prisma.OmsOrderWhereInput {
  return {
    OR: [
      {
        outboundOrder: {
          carrierShipments: {
            some: { ...ACTIVE_SHIPMENT, providerCode: codeEq(code) },
          },
        },
      },
      { AND: [noActiveShipment(), orderCodeIs(code)] },
    ],
  };
}

function serviceIdIsCourier(courierId: string): Prisma.OmsOrderWhereInput {
  const base = `${SILA_SY_CODE}:${courierId}`;
  const match = (): Prisma.StringNullableFilter => ({
    equals: base,
    mode: 'insensitive',
  });
  const matchWithArea = (): Prisma.StringNullableFilter => ({
    startsWith: `${base}:`,
    mode: 'insensitive',
  });
  return {
    OR: [
      { shippingServiceId: match() },
      { shippingServiceId: matchWithArea() },
      {
        AND: [
          { OR: [{ shippingServiceId: null }, { shippingServiceId: '' }] },
          {
            outboundOrder: {
              OR: [{ shippingServiceId: match() }, { shippingServiceId: matchWithArea() }],
            },
          },
        ],
      },
    ],
  };
}

export function buildCarrierFilterFromSpec(spec: CarrierFilterSpec): Prisma.OmsOrderWhereInput {
  switch (spec.kind) {
    case 'provider':
      return effectiveProviderIs(spec.code);
    case 'sila':
      return {
        AND: [effectiveProviderIs(SILA_SY_CODE), serviceIdIsCourier(spec.courierId)],
      };
    case 'manual':
      return {
        OR: [
          // A live shipment booked as Manual.
          {
            outboundOrder: {
              carrierShipments: {
                some: {
                  ...ACTIVE_SHIPMENT,
                  providerCode: codeEq(MANUAL_SHIPPING_CODE),
                },
              },
            },
          },
          {
            AND: [
              noActiveShipment(),
              {
                OR: [
                  orderCodeIs(MANUAL_SHIPPING_CODE),
                  {
                    // No provider code anywhere, but the order is marked Manual.
                    AND: [
                      emptyText('shippingProviderCode'),
                      {
                        OR: [{ outboundOrderId: null }, { outboundOrder: emptyOutboundCode() }],
                      },
                      markedManual(),
                    ],
                  },
                ],
              },
            ],
          },
        ],
      };
    case 'none':
      return {
        AND: [
          noActiveShipment(),
          emptyText('shippingProviderCode'),
          {
            OR: [{ outboundOrderId: null }, { outboundOrder: emptyOutboundCode() }],
          },
          // Marked Manual is its own option.
          notMarkedManual(),
          // Legacy rows with a carrier name but no provider code still have a carrier.
          emptyText('carrier'),
          {
            OR: [{ outboundOrderId: null }, { outboundOrder: { OR: [{ carrier: null }, { carrier: '' }] } }],
          },
        ],
      };
    case 'any_of':
      return { OR: spec.specs.map(buildCarrierFilterFromSpec) };
    case 'text':
      return {
        OR: [
          { carrier: { contains: spec.text, mode: 'insensitive' } },
          {
            outboundOrder: {
              carrier: { contains: spec.text, mode: 'insensitive' },
            },
          },
        ],
      };
  }
}

/** The order (or, when it has none, its outbound order) is marked Manual shipping. */
function markedManual(): Prisma.OmsOrderWhereInput {
  return {
    OR: [
      { shippingMethod: 'manual' as any },
      {
        AND: [{ shippingMethod: null }, { outboundOrder: { shippingMethod: 'manual' as any } }],
      },
    ],
  };
}

/**
 * The opposite of markedManual(), written without NOT: in SQL, NOT over a NULL column is NULL, so
 * `NOT (shipping_method = 'manual')` silently drops every order whose method is empty.
 */
function notMarkedManual(): Prisma.OmsOrderWhereInput {
  return {
    OR: [
      { shippingMethod: 'carrier' as any },
      {
        AND: [
          { shippingMethod: null },
          {
            OR: [
              { outboundOrderId: null },
              {
                outboundOrder: {
                  OR: [{ shippingMethod: null }, { shippingMethod: 'carrier' as any }],
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

function emptyOutboundCode(): Prisma.OutboundOrderWhereInput {
  return { OR: [{ shippingProviderCode: null }, { shippingProviderCode: '' }] };
}

/** Prisma WHERE for the OMS list carrier filter; null = no filtering ("All carriers"). */
export function buildCarrierFilterPrismaCondition(rawCarrier: string): Prisma.OmsOrderWhereInput | null {
  const spec = parseCarrierFilter(rawCarrier);
  return spec ? buildCarrierFilterFromSpec(spec) : null;
}

export type CarrierFilterOption = {
  value: string;
  label: string;
  labelAr: string;
  /** Sila couriers are shown indented under "Sila". */
  indent?: boolean;
};

/** Dropdown options for the OMS carrier filter (enabled providers from the DB, Sila couriers, Manual, none). */
export function buildCarrierFilterOptions(
  providers: Array<{ code: string; name: string; enabled: boolean }>,
  couriers: Array<{ id: string; name: string }> = listKnownCouriers(),
): CarrierFilterOption[] {
  const options: CarrierFilterOption[] = [{ value: '', label: 'All carriers', labelAr: 'جميع شركات الشحن' }];
  const hidden = new Set<string>([MANUAL_SHIPPING_CODE, 'MOCK_CARRIER']);
  for (const p of [...providers].sort((a, b) => a.name.localeCompare(b.name))) {
    const code = p.code.trim().toUpperCase();
    if (!p.enabled || hidden.has(code)) continue;
    options.push({ value: `provider:${code}`, label: p.name, labelAr: p.name });
    if (code === SILA_SY_CODE) {
      for (const c of couriers) {
        options.push({
          value: `sila:${c.id}`,
          label: c.name,
          labelAr: c.name,
          indent: true,
        });
      }
    }
  }
  options.push({ value: 'manual', label: 'Manual', labelAr: 'يدوي' });
  options.push({
    value: 'none',
    label: 'No carrier yet',
    labelAr: 'بدون شركة شحن بعد',
  });
  return options;
}
