/** What a client may see of a settlement (D10, J1, J2, J4). */
import { feature } from '../../test-support/feature';

const mapper = () => feature<any>('modules/settlements/client-settlement.mapper');

const adminDetail = {
  id: 'S-1',
  number: 'STL-000001',
  status: 'issued',
  companyId: 'C-1',
  createdById: 'U-1',
  summary: { totalCod: '100.00', totalFees: '50.00', net: '50.00', carrierCostsUsd: '20.00', shippingMarginUsd: '10.00' },
  lines: [
    {
      id: 'L-1',
      kind: 'oms',
      orderNumber: 'OMS-1',
      cod: '10.00',
      codFee: '1.00',
      fulfillmentFee: '1.00',
      shippingFee: '3.00',
      net: '5.00',
      carrierCostUsd: '2.00',
      carrierCostOriginal: '200',
      carrierCostCurrency: 'SYP_NEW',
      fxRate: '100',
      fxSource: 'manual',
      fxAt: '2026-12-05T00:00:00Z',
      shippingMargin: '1.00',
      marginStatus: 'ok',
      carrierName: 'BABEL_EXPRESS',
      shippingFeeAdjustment: { from: '3.00', to: '4.00', reason: 'Heavier than declared', actorId: 'U-9' },
      flags: ['loss'],
      editReason: 'internal note',
    },
  ],
};

const FORBIDDEN_KEYS = [
  'carrierCostUsd',
  'carrierCostOriginal',
  'carrierCostCurrency',
  'fxRate',
  'fxSource',
  'fxAt',
  'shippingMargin',
  'marginStatus',
  'carrierName',
  'carrierCostsUsd',
  'shippingMarginUsd',
  'createdById',
  'actorId',
  'editReason',
  'flags',
];

function keysDeep(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysDeep(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      keysDeep(v, out);
    }
  }
  return out;
}

describe('D10/J2 client view never contains carrier or internal data', () => {
  it('strips every carrier, conversion, margin and internal field', () => {
    const view = mapper().toClientSettlement(adminDetail);
    const keys = keysDeep(view);
    for (const k of FORBIDDEN_KEYS) expect(keys.has(k)).toBe(false);
  });

  it('keeps what the client needs: COD, fees, net per line and in the summary', () => {
    const view = mapper().toClientSettlement(adminDetail);
    expect(view.summary).toMatchObject({ totalCod: '100.00', totalFees: '50.00', net: '50.00' });
    expect(view.lines[0]).toMatchObject({ orderNumber: 'OMS-1', cod: '10.00', codFee: '1.00', fulfillmentFee: '1.00', shippingFee: '3.00', net: '5.00' });
  });

  it('J4 keeps the reason for a shipping-fee change, without who made it', () => {
    const view = mapper().toClientSettlement(adminDetail);
    expect(view.lines[0].shippingFeeAdjustment).toEqual({ from: '3.00', to: '4.00', reason: 'Heavier than declared' });
  });
});

describe('J1 which settlement states a client can see', () => {
  it('issued, settled and cancelled only; never draft', () => {
    const m = mapper();
    expect(m.isVisibleToClient('draft')).toBe(false);
    for (const s of ['issued', 'settled', 'cancelled']) expect(m.isVisibleToClient(s)).toBe(true);
  });
});
