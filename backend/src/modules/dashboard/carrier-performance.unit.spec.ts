import {
  CarrierOrderRow,
  CarrierShipmentRow,
  carrierKeys,
  carrierPerformance,
  MIN_FINISHED_FOR_INSIGHTS,
} from './carrier-performance';

const COURIER = '4e2a25c4-fadc-42ca-89c7-26e26d740fd7';

const shipment = (providerCode: string, extra: Partial<CarrierShipmentRow> = {}): CarrierShipmentRow => ({
  providerCode,
  status: 'created',
  supersededAt: null,
  ...extra,
});
const order = (status: string, code: string, extra: Partial<CarrierOrderRow> = {}): CarrierOrderRow => ({
  status,
  shippingFee: null,
  providerCode: code,
  serviceId: null,
  outboundProviderCode: null,
  outboundServiceId: null,
  shipments: [],
  ...extra,
});
const many = (n: number, make: () => CarrierOrderRow) => Array.from({ length: n }, make);

describe('carrierKeys', () => {
  it('prefers the live shipment over the codes on the order', () => {
    expect(carrierKeys(order('shipped', 'SILA_SY', { shipments: [shipment('BABEL_EXPRESS')] }))).toEqual([
      'provider:BABEL_EXPRESS',
    ]);
    expect(
      carrierKeys(order('shipped', 'SENA_EXPRESS', { shipments: [shipment('BABEL_EXPRESS', { status: 'failed' })] })),
    ).toEqual(['provider:SENA_EXPRESS']);
  });

  it('adds the Sila courier when the order records it, and leaves manual out', () => {
    expect(carrierKeys(order('shipped', 'SILA_SY', { serviceId: `SILA_SY:${COURIER}:x` }))).toEqual([
      'provider:SILA_SY',
      `sila:${COURIER}`,
    ]);
    expect(carrierKeys(order('shipped', 'manual'))).toEqual([]);
    expect(carrierKeys(order('shipped', '', { outboundProviderCode: 'FATIH_CARGO' }))).toEqual(['provider:FATIH_CARGO']);
  });
});

describe('carrierPerformance', () => {
  const name = (key: string) => key;

  it('counts delivered, returned and in progress and ignores cancelled orders', () => {
    const { rows } = carrierPerformance(
      [
        ...many(3, () => order('delivered', 'A_CARRIER')),
        order('returned', 'A_CARRIER'),
        order('shipped', 'A_CARRIER'),
        order('cancelled', 'A_CARRIER'),
      ],
      name,
      false,
    );
    expect(rows).toEqual([
      expect.objectContaining({ delivered: 3, returned: 1, inProgress: 1, successRate: 75, returnRate: 25 }),
    ]);
    expect(rows[0]).not.toHaveProperty('carrierCost');
    expect(rows[0]).not.toHaveProperty('shippingFee');
  });

  it('never adds currencies together and uses the stored rate when there is one', () => {
    const cost = (extra: Partial<CarrierShipmentRow>) =>
      order('delivered', 'A_CARRIER', { shipments: [shipment('A_CARRIER', extra)] });
    const { rows } = carrierPerformance(
      [
        cost({ shippingCost: '4', currency: 'USD' }),
        cost({ shippingCost: '26000', currency: 'SYP', costFxRate: '13000' }),
        cost({ shippingCost: '500', currency: 'SYP' }),
        cost({}),
        order('delivered', 'A_CARRIER', { shippingFee: '5' }),
        order('delivered', 'A_CARRIER', { shippingFee: 0 }),
      ],
      name,
      true,
    );
    expect(rows[0].carrierCost).toEqual({
      averages: [
        { currency: 'USD', average: '3.00', count: 2 },
        { currency: 'SYP_NEW', average: '500.00', count: 1 },
      ],
      withoutCost: 1,
    });
    expect(rows[0].shippingFee).toEqual({ average: '5.00', count: 1 });
  });

  it('gives insights only for carriers with enough finished orders', () => {
    const withCost = (status: string, code: string, usd: string) => () =>
      order(status, code, { shipments: [shipment(code, { shippingCost: usd, currency: 'USD' })] });
    const { insights } = carrierPerformance(
      [
        // Cheap and good.
        ...many(5, withCost('delivered', 'GOOD', '2')),
        // Expensive and bad.
        ...many(2, withCost('delivered', 'BAD', '6')),
        ...many(3, withCost('returned', 'BAD', '6')),
        // Perfect but below the minimum.
        ...many(MIN_FINISHED_FOR_INSIGHTS - 1, withCost('delivered', 'FEW', '1')),
      ],
      name,
      true,
    );
    expect(insights).toEqual([
      { kind: 'best_success', key: 'provider:GOOD' },
      { kind: 'worst_success', key: 'provider:BAD' },
      { kind: 'most_expensive', key: 'provider:BAD' },
      { kind: 'best_value', key: 'provider:GOOD' },
    ]);
  });

  it('says nothing when there is nothing to compare', () => {
    expect(carrierPerformance(many(9, () => order('delivered', 'ONLY')), name, true).insights).toEqual([]);
  });
});
