import {
  buildCarrierFilterOptions,
  buildCarrierFilterPrismaCondition,
  parseCarrierFilter,
} from './shipping-carrier-filter';
import { ACTIVE_CARRIER_SHIPMENT_WHERE } from './shipping-lifecycle.util';
import { KNOWN_COURIERS } from './shipping-carrier-resolver';

/** Tiny evaluator for the subset of Prisma where-operators the carrier filter uses. */
function matches(rec: any, where: any): boolean {
  if (where == null) return true;
  return Object.entries(where).every(([key, cond]: [string, any]) => {
    if (key === 'AND') return (cond as any[]).every((c) => matches(rec, c));
    if (key === 'OR') return (cond as any[]).some((c) => matches(rec, c));
    if (key === 'NOT') return !matches(rec, cond);
    return field(rec?.[key], cond);
  });
}
function field(val: any, cond: any): boolean {
  if (cond === null) return val == null;
  if (Array.isArray(val) || (cond && (cond.some || cond.none))) {
    const arr: any[] = val ?? [];
    if (cond.some) return arr.some((x) => matches(x, cond.some));
    if (cond.none) return !arr.some((x) => matches(x, cond.none));
  }
  if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
    const keys = Object.keys(cond);
    const isOp = keys.some((k) => ['equals', 'startsWith', 'contains', 'not', 'notIn', 'in'].includes(k));
    if (!isOp) return val != null && matches(val, cond); // relation filter
    const ci = cond.mode === 'insensitive';
    const n = (x: any) => (ci && typeof x === 'string' ? x.toLowerCase() : x);
    if ('equals' in cond && n(val) !== n(cond.equals)) return false;
    if ('startsWith' in cond && !(typeof val === 'string' && n(val).startsWith(n(cond.startsWith)))) return false;
    if ('contains' in cond && !(typeof val === 'string' && n(val).includes(n(cond.contains)))) return false;
    if ('notIn' in cond && cond.notIn.includes(val)) return false;
    if ('not' in cond && val === cond.not) return false;
    return true;
  }
  return val === cond;
}

const SILA_A = 'fd4f088d-243b-4582-bb72-bb97c69b589c'; // ترابط
const SILA_B = '4e2a25c4-fadc-42ca-89c7-26e26d740fd7'; // مسارات

type O = Record<string, any>;
function order(o: O): O {
  return {
    carrier: null,
    shippingProviderCode: null,
    shippingServiceId: null,
    shippingMethod: null,
    outboundOrderId: o.outbound ? 'ob' : null,
    outboundOrder: o.outbound ?? null,
    ...o,
    outbound: undefined,
  };
}
function ob(o: O = {}): O {
  return { carrier: null, shippingProviderCode: null, shippingServiceId: null, shippingMethod: null, carrierShipments: [], ...o };
}
const ship = (providerCode: string, extra: O = {}) => ({ providerCode, status: 'created', supersededAt: null, ...extra });

const orders: Record<string, O> = {
  babel: order({ shippingProviderCode: 'BABEL_EXPRESS', carrier: 'Babel Express', outbound: ob({ carrierShipments: [ship('BABEL_EXPRESS')] }) }),
  babelCodeOnly: order({ shippingProviderCode: 'BABEL_EXPRESS' }),
  silaA: order({ shippingProviderCode: 'SILA_SY', shippingServiceId: `SILA_SY:${SILA_A}:area1`, outbound: ob({ carrierShipments: [ship('SILA_SY')] }) }),
  silaB: order({ shippingProviderCode: 'SILA_SY', shippingServiceId: `SILA_SY:${SILA_B}`, outbound: ob({ carrierShipments: [ship('SILA_SY')] }) }),
  silaViaOutbound: order({ outbound: ob({ shippingProviderCode: 'SILA_SY', shippingServiceId: `SILA_SY:${SILA_A}` }) }),
  // stale: switched from Sila(ترابط) to Babel; old text and service id left behind.
  staleToBabel: order({
    carrier: 'ترابط',
    shippingProviderCode: 'SILA_SY',
    shippingServiceId: `SILA_SY:${SILA_A}`,
    outbound: ob({ carrier: 'ترابط', carrierShipments: [ship('BABEL_EXPRESS'), ship('SILA_SY', { supersededAt: new Date() })] }),
  }),
  failedSila: order({ shippingProviderCode: 'BABEL_EXPRESS', outbound: ob({ carrierShipments: [ship('SILA_SY', { status: 'failed' })] }) }),
  senaName: order({ carrier: 'Babel-like text', shippingProviderCode: 'SENA_EXPRESS' }),
  manualCode: order({ shippingProviderCode: 'MANUAL', shippingMethod: 'manual' }),
  manualMethod: order({ shippingMethod: 'manual' }),
  manualViaOutbound: order({ outbound: ob({ shippingMethod: 'manual' }) }),
  // Old rows: a live shipment booked with the lower-case code "manual".
  manualLiveLower: order({ carrier: 'manual', outbound: ob({ carrier: 'manual', carrierShipments: [ship('manual')] }) }),
  none: order({}),
  noneWithOutbound: order({ outbound: ob() }),
  legacyTextOnly: order({ carrier: 'تكامل' }),
};

const ids = (value: string) => {
  const w = buildCarrierFilterPrismaCondition(value);
  return Object.keys(orders).filter((k) => matches(orders[k], w)).sort();
};

describe('carrier filter parsing', () => {
  it('maps new values', () => {
    expect(parseCarrierFilter('provider:babel_express')).toEqual({ kind: 'provider', code: 'BABEL_EXPRESS' });
    expect(parseCarrierFilter(`sila:${SILA_A}`)).toEqual({ kind: 'sila', courierId: SILA_A });
    expect(parseCarrierFilter('provider:MANUAL')).toEqual({ kind: 'manual' });
    expect(parseCarrierFilter('manual')).toEqual({ kind: 'manual' });
    expect(parseCarrierFilter('none')).toEqual({ kind: 'none' });
  });
  it('maps legacy names', () => {
    expect(parseCarrierFilter('Babel Express')).toEqual({ kind: 'provider', code: 'BABEL_EXPRESS' });
    expect(parseCarrierFilter('ترابط')).toEqual({ kind: 'sila', courierId: SILA_A });
    expect(parseCarrierFilter('Masarat (مسارات)')).toEqual({ kind: 'sila', courierId: SILA_B });
    const jood = parseCarrierFilter('ديليفرو جود') as any;
    expect(jood.kind).toBe('any_of');
    expect(jood.specs).toEqual(
      expect.arrayContaining([{ kind: 'provider', code: 'DELIVERY_JOUD' }]),
    );
  });
  it('unknown text falls back to carrier-name text only', () => {
    expect(parseCarrierFilter('تكامل')).toEqual({ kind: 'text', text: 'تكامل' });
    expect(parseCarrierFilter('  ')).toBeNull();
  });
  it('knows every built-in courier name', () => {
    for (const [id, name] of Object.entries(KNOWN_COURIERS)) {
      expect(JSON.stringify(parseCarrierFilter(name))).toContain(id);
    }
  });
});

describe('carrier filter matching (no cross-contamination)', () => {
  it('uses the same active-shipment rule as the rest of the app', () => {
    const w = JSON.stringify(buildCarrierFilterPrismaCondition('provider:BABEL_EXPRESS'));
    expect(w).toContain(JSON.stringify(ACTIVE_CARRIER_SHIPMENT_WHERE.status));
    expect(w).toContain('"supersededAt":null');
  });
  it('all carriers = no condition', () => {
    expect(buildCarrierFilterPrismaCondition('')).toBeNull();
  });
  it('Babel returns only Babel (even when stale text names another carrier)', () => {
    expect(ids('provider:BABEL_EXPRESS')).toEqual(['babel', 'babelCodeOnly', 'failedSila', 'staleToBabel']);
  });
  it('legacy "Babel Express" gives the same result', () => {
    expect(ids('Babel Express')).toEqual(ids('provider:BABEL_EXPRESS'));
  });
  it('Sila returns every Sila-routed order, not the switched or failed ones', () => {
    expect(ids('provider:SILA_SY')).toEqual(['silaA', 'silaB', 'silaViaOutbound']);
  });
  it('a Sila courier returns only that courier', () => {
    expect(ids(`sila:${SILA_A}`)).toEqual(['silaA', 'silaViaOutbound']);
    expect(ids(`sila:${SILA_B}`)).toEqual(['silaB']);
  });
  it('legacy courier name maps to the exact courier', () => {
    expect(ids('ترابط')).toEqual(['silaA', 'silaViaOutbound']);
  });
  it('SENA only SENA', () => {
    expect(ids('provider:SENA_EXPRESS')).toEqual(['senaName']);
  });
  it('Manual only returns orders marked manual', () => {
    expect(ids('manual')).toEqual(['manualCode', 'manualLiveLower', 'manualMethod', 'manualViaOutbound']);
  });
  it('No carrier yet only returns unassigned orders (legacy text-only rows keep their carrier)', () => {
    expect(ids('none')).toEqual(['none', 'noneWithOutbound']);
  });
  it('unknown text only searches carrier names', () => {
    expect(ids('تكامل')).toEqual(['legacyTextOnly']);
  });
  it('every order lands in at most one of babel / sila / sena / manual / none', () => {
    const groups = ['provider:BABEL_EXPRESS', 'provider:SILA_SY', 'provider:SENA_EXPRESS', 'manual', 'none'].map(ids);
    for (const key of Object.keys(orders)) {
      expect(groups.filter((g) => g.includes(key)).length).toBeLessThanOrEqual(1);
    }
  });
});

describe('carrier filter options', () => {
  const providers = [
    { code: 'SILA_SY', name: 'Sila', enabled: true },
    { code: 'BABEL_EXPRESS', name: 'Babel Express', enabled: true },
    { code: 'MANUAL', name: 'Manual', enabled: true },
    { code: 'MOCK_CARRIER', name: 'Mock', enabled: true },
    { code: 'FATIH_CARGO', name: 'Fatih', enabled: false },
  ];
  it('lists enabled providers, Sila couriers under Sila, Manual and none', () => {
    const o = buildCarrierFilterOptions(providers, [{ id: SILA_A, name: 'ترابط' }]);
    expect(o.map((x) => x.value)).toEqual([
      '',
      'provider:BABEL_EXPRESS',
      'provider:SILA_SY',
      `sila:${SILA_A}`,
      'manual',
      'none',
    ]);
    expect(o.find((x) => x.value === `sila:${SILA_A}`)?.indent).toBe(true);
    expect(o.every((x) => x.label && x.labelAr)).toBe(true);
  });

  it('builds "No carrier yet" without NOT, so orders with an empty shipping method are not dropped by SQL NULL logic', () => {
    const where = buildCarrierFilterPrismaCondition('none');
    expect(JSON.stringify(where)).not.toContain('"NOT"');
  });
});
