import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { CreateClientOmsOrderDto } from '../../modules/client-portal/oms/dto/create-client-oms-order.dto';
import { CreateOmsOrderDto, UpdateOmsOrderDto } from '../../modules/oms/dto/oms-order.dto';
import { UpdateShippingDetailsDto } from '../../modules/outbound/dto/update-shipping-details.dto';
import {
  assertMaySetDollarFee,
  assertRequestCurrency,
  assertSameCurrency,
  assertWholeLiraAmount,
  assertWholeLiraLines,
  newOrderMoney,
} from './request-currency';

const codeOf = (given: unknown, current: 'USD' | 'SYP_NEW') => {
  try {
    return assertRequestCurrency(given, current);
  } catch (err) {
    return (err as { getResponse(): { code: string } }).getResponse().code;
  }
};

describe('(A4) the currency a new order was typed in', () => {
  it.each([undefined, null, '', '  ', 'USD', 'usd', ' Usd '])('dollars now: %p passes, as before', (given) => {
    expect(codeOf(given, 'USD')).toBe('USD');
  });

  it.each(['SYP', 'syp', 'SYP_NEW', ' ل.س '])('lira now: %p is the new lira', (given) => {
    expect(codeOf(given, 'SYP_NEW')).toBe('SYP_NEW');
  });

  it.each([undefined, null, '', 'USD', 'SYP_OLD', 'EUR', 'OLD_SYP', 5, {}])('lira now: %p is refused, never guessed', (given) => {
    expect(codeOf(given, 'SYP_NEW')).toBe('ORDER_CURRENCY_CHANGED');
  });

  it.each(['SYP', 'SYP_NEW', 'EUR', 5])('dollars now: %p is refused', (given) => {
    expect(codeOf(given, 'USD')).toBe('ORDER_CURRENCY_CHANGED');
  });

  it('says in both languages which currency orders are in, and never the database code', () => {
    const say = (current: 'USD' | 'SYP_NEW') => {
      try {
        assertRequestCurrency('EUR', current);
      } catch (err) {
        return (err as { getResponse(): { message: string } }).getResponse().message;
      }
      return '';
    };
    expect(say('SYP_NEW')).toBe('Orders are now in Syrian lira (SYP). Check the amounts and send again. / الطلبات الآن بالليرة السورية. راجع المبالغ وأرسل من جديد.');
    expect(say('USD')).toBe('Orders are now in US dollars (USD). Check the amounts and send again. / الطلبات الآن بالدولار. راجع المبالغ وأرسل من جديد.');
  });
});

describe('(A4) newOrderMoney: what is saved on a new order', () => {
  const db = (orderCurrency: string, manualRate: string | null) => ({
    moneySettings: { findUnique: jest.fn().mockResolvedValue({ orderCurrency }) },
    shippingFxSettings: { findUnique: jest.fn().mockResolvedValue({ manualRate }) },
  });

  it('dollars: one read, no estimate rate', async () => {
    const tx = db('USD', '12000');
    expect(await newOrderMoney(tx as never, 'USD')).toEqual({ currency: 'USD', feeEstimateRate: null });
    expect([tx.moneySettings.findUnique.mock.calls.length, tx.shippingFxSettings.findUnique.mock.calls.length]).toEqual([1, 0]);
  });

  it('lira: one read more, for the rate of the moment', async () => {
    const tx = db('SYP_NEW', '12000');
    const made = await newOrderMoney(tx as never, 'SYP');
    expect([made.currency, made.feeEstimateRate?.toString()]).toEqual(['SYP_NEW', '120']);
    expect([tx.moneySettings.findUnique.mock.calls.length, tx.shippingFxSettings.findUnique.mock.calls.length]).toEqual([1, 1]);
  });

  it('lira without a usable rate: no estimate rate, no refusal', async () => {
    expect(await newOrderMoney(db('SYP_NEW', null) as never, 'SYP')).toEqual({ currency: 'SYP_NEW', feeEstimateRate: null });
  });
});

describe('FIN-0004, changed by D-160: the currency field of a request', () => {
  const given = (cls: new () => object, currency: unknown) => {
    const dto = plainToInstance(cls, { currency }) as { currency?: unknown };
    return validateSync(dto).some((e) => e.property === 'currency') ? 'refused' : dto.currency;
  };
  const dtos = [CreateOmsOrderDto, UpdateOmsOrderDto, CreateClientOmsOrderDto, UpdateShippingDetailsDto];

  it('FIN-0004 a currency or none reaches the service, which compares it with the switch or the order', () => {
    for (const cls of dtos) expect(['USD', 'SYP', 'EUR', undefined, ' '].map((c) => given(cls, c))).toEqual(['USD', 'SYP', 'EUR', undefined, undefined]);
  });

  it('FIN-0004 something that is no text, or a long text, is refused', () => {
    for (const cls of dtos) for (const c of [5, {}, ['USD'], 'x'.repeat(17)]) expect(given(cls, c)).toBe('refused');
  });
});

const refusal = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    const body = (err as { getResponse(): { code: string; fields?: Record<string, string> } }).getResponse();
    return [body.code, ...Object.keys(body.fields ?? {})].join(' ');
  }
  return 'ok';
};

describe('(A5) a saved order keeps its currency', () => {
  it.each([
    ['USD', 'USD', 'ok'], ['usd', null, 'ok'], [undefined, 'SYP_NEW', 'ok'], ['', 'SYP_NEW', 'ok'], ['SYP', 'SYP_NEW', 'ok'], ['SYP_NEW', 'SYP_NEW', 'ok'],
    ['SYP', 'SYP', 'ok'], ['USD', 'SYP_NEW', 'ORDER_CURRENCY_FIXED'], ['SYP', 'USD', 'ORDER_CURRENCY_FIXED'], ['USD', 'SYP', 'ORDER_CURRENCY_FIXED'],
    ['EUR', 'USD', 'ORDER_CURRENCY_FIXED'], [5, 'USD', 'ORDER_CURRENCY_FIXED'],
  ])('%p on an order in %p: %s', (given, stored, expected) => {
    expect(refusal(() => assertSameCurrency(given, stored))).toBe(expected);
  });
});

describe('(A4, A5) lira has no fractions', () => {
  it('typed amounts', () => {
    expect([2500, 0, null, undefined].map((a) => refusal(() => assertWholeLiraAmount('SYP_NEW', 'codAmount', a)))).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(refusal(() => assertWholeLiraAmount('SYP_NEW', 'codAmount', 2500.5))).toBe('WHOLE_LIRA codAmount');
    expect([refusal(() => assertWholeLiraAmount('USD', 'codAmount', 2500.5)), refusal(() => assertWholeLiraAmount(null, 'codAmount', 2500.5))]).toEqual(['ok', 'ok']);
  });

  it('lines: price, discount, and quantity x price', () => {
    const lines = (over: object) => refusal(() => assertWholeLiraLines('SYP_NEW', [{ unitPrice: 10, requestedQuantity: 1 }, { unitPrice: 1500, requestedQuantity: 2, ...over }]));
    expect(lines({})).toBe('ok');
    expect(lines({ unitPrice: null })).toBe('ok');
    expect(lines({ unitPrice: 1500.5 })).toBe('WHOLE_LIRA lines.1.unitPrice');
    expect(lines({ discountAmount: 0.5 })).toBe('WHOLE_LIRA lines.1.discountAmount');
    expect(lines({ requestedQuantity: 0.333 })).toBe('WHOLE_LIRA lines.1.unitPrice');
    expect(lines({ requestedQuantity: 0.1, unitPrice: 30 })).toBe('ok');
    expect(refusal(() => assertWholeLiraLines('USD', [{ unitPrice: 1.25, requestedQuantity: 0.3 }]))).toBe('ok');
  });
});

describe('(A5) who sets the dollar price of a lira order', () => {
  it.each([['super_admin', 'ok'], ['wh_manager', 'DOLLAR_PRICE_FORBIDDEN'], ['finance', 'DOLLAR_PRICE_FORBIDDEN'], ['client_admin', 'DOLLAR_PRICE_FORBIDDEN'], [null, 'DOLLAR_PRICE_FORBIDDEN']])('%p: %s', (role, expected) => {
    expect(refusal(() => assertMaySetDollarFee('SYP_NEW', { role }))).toBe(expected);
    expect(refusal(() => assertMaySetDollarFee('USD', { role }))).toBe('ok');
  });
});
