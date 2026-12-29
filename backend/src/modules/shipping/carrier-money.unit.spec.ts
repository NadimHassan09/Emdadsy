/** D-168 (task A10): one gate for the money a carrier is asked to collect. */
import { BabelExpressAdapter } from './providers/babel-express/babel-express.adapter';
import { requestsOf } from '../../integration-tests/lira/carrier-http';
import { codForCarrier, feeInCodCurrency } from './carrier-money';
import { DELIVERY_JOUD_CODE, FATIH_CARGO_CODE, SILA_SY_CODE } from './shipping.constants';

const gate = (over: object = {}) =>
  codForCarrier({ providerCode: 'BABEL_EXPRESS', codAmount: 3000, orderCurrency: 'SYP_NEW', liraAllowed: null, ...over } as never);
const sent = (amount: number) => ({ ok: true, amount, currency: 'SYP', newPound: true });
const NOTHING = { ok: true, amount: 0, currency: 'USD', newPound: false };

describe('codForCarrier', () => {
  it.each(['BABEL_EXPRESS', SILA_SY_CODE, FATIH_CARGO_CODE])('%s collects the exact lira', (providerCode) => {
    expect(gate({ providerCode })).toEqual(sent(3000));
  });

  it("refuses lira for Joud's direct connection, whose request names no currency, unless a super admin allows it", () => {
    expect(gate({ providerCode: DELIVERY_JOUD_CODE })).toMatchObject({ ok: false, code: 'CARRIER_NOT_FOR_LIRA' });
    expect(gate({ providerCode: DELIVERY_JOUD_CODE, liraAllowed: true })).toEqual(sent(3000));
    expect(gate({ liraAllowed: false })).toMatchObject({ ok: false, code: 'CARRIER_NOT_FOR_LIRA' });
  });

  it.each([null, 0, undefined])('nothing to collect (%s) passes for every carrier and currency, as 0 USD', (codAmount) => {
    for (const orderCurrency of ['SYP_NEW', 'USD', 'SYP']) {
      expect(gate({ providerCode: DELIVERY_JOUD_CODE, codAmount, orderCurrency, liraAllowed: false })).toEqual(NOTHING);
    }
  });

  it.each(['Mersal', 'شركة مرسال'])('a courier that collects dollars only (%s) gets no lira COD, and still a dollar one', (courierName) => {
    expect(gate({ providerCode: SILA_SY_CODE, courierName })).toMatchObject({ ok: false, code: 'COURIER_DOLLARS_ONLY' });
    expect(gate({ providerCode: SILA_SY_CODE, courierName, codAmount: 0 })).toEqual(NOTHING);
    expect(gate({ providerCode: SILA_SY_CODE, courierName, codAmount: 45.5, orderCurrency: 'USD' })).toEqual({ ok: true, amount: 45.5, currency: 'USD', newPound: false });
  });

  it('refuses a part of a lira', () => {
    expect(gate({ codAmount: 3000.5 })).toMatchObject({ ok: false, code: 'WHOLE_LIRA_ONLY' });
  });

  it.each(['SYP', 'EUR'])('never guesses the saved code %s', (orderCurrency) => {
    expect(gate({ orderCurrency })).toMatchObject({ ok: false, code: 'UNKNOWN_CURRENCY' });
  });

  it('says why in both languages, without the database code', () => {
    for (const over of [{ liraAllowed: false }, { courierName: 'Mersal' }, { codAmount: 1.5 }, { orderCurrency: 'SYP' }]) {
      const r = gate(over) as { reason: { ar: string; en: string } };
      expect(r.reason.en).toMatch(/^[\x20-\x7e]+$/);
      expect(r.reason.ar).toMatch(/[\u0600-\u06FF]/);
      expect(JSON.stringify(r.reason)).not.toContain('SYP_NEW');
    }
  });
});

describe('what goes over the wire for a lira COD', () => {
  const lira = { codAmount: 3000, currency: 'SYP', carrierShippingFee: null };
  it('Babel is told it is the new lira', async () => {
    const [last] = (await requestsOf('BABEL_EXPRESS', lira)).slice(-1);
    expect((last.body as { shipment: { cod: object } }).shipment.cod).toEqual({ amount: 3000, currency: 'SYP', isNewSYP: true });
  });
  it.each(['SYP', 'SYP_NEW'])('no request carries the database code when an adapter is given %s', async (currency) => {
    for (const code of ['BABEL_EXPRESS', 'SILA_SY', 'FATIH_CARGO'] as const) {
      const body = JSON.stringify(await requestsOf(code, { ...lira, currency }));
      expect(body).toContain('3000');
      expect(body).toContain('"SYP"');
      expect(body).not.toContain('SYP_NEW');
    }
  });
});

describe('feeInCodCurrency: Sila adds this fee to the COD, so it must be the same money', () => {
  it.each([
    [480, 'SYP', 'SYP', 480],
    [480, 'SYP_NEW', 'SYP', 480],
    [480.5, 'SYP', 'SYP', 481],
    [3.5, 'USD', 'SYP', null],
    [3.5, null, 'SYP', null],
    [3.5, 'USD', 'USD', 3.5],
    [3.5, null, 'USD', 3.5],
    [480, 'SYP', 'USD', null],
    [null, 'USD', 'USD', null],
    [-1, 'USD', 'USD', null],
  ])('fee %s %s on a %s COD: %s', (price, feeCurrency, cod, expected) => {
    expect(feeInCodCurrency(price, feeCurrency, cod as 'USD' | 'SYP')).toBe(expected);
  });
});

describe("Babel's price (A12 5)", () => {
  const priceOf = (answer: object) =>
    new BabelExpressAdapter({ post: async () => ({ status: 'success', details: {}, ...answer }) } as never).getQuote(
      { username: 'x', password: 'y' },
      { packageType: 'box', weightKg: 2, deliveryType: 'hub', pickupType: 'address', receiverLat: 33.5, receiverLng: 36.3, neighbourhoodId: 6 } as never,
    );
  it.each([
    ['no unit', { price: 480 }, 480],
    ['says new lira', { price: 480, isNewSYP: true }, 480],
    ['says old lira', { price: 48000, isNewSYP: false }, 480],
  ])('%s: 480 new lira', async (_name, answer, price) => {
    expect(await priceOf(answer)).toMatchObject({ price, currency: 'SYP_NEW' });
  });
});
