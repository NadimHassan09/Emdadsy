/**
 * D-148: a client API order refusal says exactly which field failed and how to fix it, and lists
 * every problem of the order at once (2026-12-18: a client's order was refused with only
 * "Please enter a valid phone number for Syria.", and nothing in the logs said why).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { BadRequestException } from '@nestjs/common';
import { OmsOrderStatus } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { ShippingGeoService } from '../../shipping/shipping-geo.service';
import { ClientOmsOrdersService } from '../oms/client-oms-orders.service';
import { explainRecipientPhoneRefusal } from './api-phone-explain';
import { canonicalApiDocs } from './canonical-api-docs';
import { ExternalCreateOmsOrderDto, ExternalOmsAddressDto } from './dto/external-create-oms-order.dto';
import { ExternalOmsService } from './external-oms.service';

const client: ClientPrincipal = {
  id: 'user-1',
  companyId: 'company-1',
  companyName: 'Company 1',
  fullName: 'Client Admin',
  role: 'client_admin',
  email: 'client@example.com',
} as ClientPrincipal;

function ymd(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function goodDto(over: Partial<ExternalCreateOmsOrderDto> = {}): ExternalCreateOmsOrderDto {
  return {
    externalOrderId: 'EXT-147-1',
    requiredShipDate: ymd(1),
    recipientName: 'Omar Khaled',
    countryCode: '963',
    recipientPhone: '944123456',
    paymentMethod: 'COD',
    address: { governorate: 'حلب', city: 'أتارب', neighborhood: 'أرناز' },
    lines: [{ sku: 'SKU-1', quantity: 1, unitPrice: 15 }],
    ...over,
  } as ExternalCreateOmsOrderDto;
}

function setup() {
  const oms = {
    findByExternalReference: jest.fn().mockResolvedValue(null),
    findOne: jest.fn(),
    newOrderCurrency: jest.fn().mockResolvedValue('USD'),
    resolveSkus: jest.fn().mockResolvedValue(new Map([['SKU-1', 'p-1']])),
    createFromApi: jest.fn().mockResolvedValue({
      id: 'oms-1',
      orderNumber: 'OMS-1',
      status: OmsOrderStatus.waiting_for_confirmation,
      lines: [],
    }),
  };
  const geo = {
    lookupBoundary: jest.fn().mockResolvedValue(null),
    containsPoint: jest.fn().mockReturnValue(false),
    findGovernorateByName: jest.fn().mockResolvedValue(null),
    findCityByName: jest.fn().mockResolvedValue(null),
  };
  const service = new ExternalOmsService(
    oms as unknown as ClientOmsOrdersService,
    geo as unknown as ShippingGeoService,
  );
  return { service, oms };
}

async function refusal(service: ExternalOmsService, dto: ExternalCreateOmsOrderDto) {
  try {
    await service.create(client, dto);
  } catch (err) {
    expect(err).toBeInstanceOf(BadRequestException);
    return (err as BadRequestException).getResponse() as {
      code: string;
      message: string;
      fields: Record<string, string>;
    };
  }
  throw new Error('expected the order to be refused');
}

describe('D-148 phone refusal explains the number shape (no number echoed)', () => {
  it('a Syrian mobile with a missing digit names the digit count and the right format', () => {
    const msg = explainRecipientPhoneRefusal('94412345', 'SY', '963');
    expect(msg).toContain('8 digits');
    expect(msg).toContain('exactly 9');
    expect(msg).toContain('944123456');
    expect(msg).not.toContain('94412345 ');
  });

  it('an extra digit is called out too', () => {
    expect(explainRecipientPhoneRefusal('09441234567', 'SY', '963')).toContain('10 digits');
  });

  it('an unknown Syrian prefix names the prefix and the accepted ones', () => {
    const msg = explainRecipientPhoneRefusal('0912345678', 'SY', '963');
    expect(msg).toContain('091');
    expect(msg).toContain('093');
    expect(msg).toContain('099');
  });

  it('two numbers sent in one field are recognised', () => {
    expect(explainRecipientPhoneRefusal('09441234560933123456', 'SY', '963')).toMatch(/one phone number only/);
  });

  it('a foreign number with countryCode 963 is pointed at countryCode', () => {
    const msg = explainRecipientPhoneRefusal('5321234567', 'SY', '963');
    expect(msg).toMatch(/countryCode/);
  });

  it('a number invalid for another country names that country and suggests 963', () => {
    const msg = explainRecipientPhoneRefusal('12', 'TR', '90');
    expect(msg).toMatch(/T(u|ü)rk/);
    expect(msg).toContain('"963"');
  });
});

describe('D-148 ExternalOmsService refusals', () => {
  it('the 2026-12-18 case: an invalid Syrian phone is refused with the field, the reason and the fix', async () => {
    const { service, oms } = setup();
    const r = await refusal(service, goodDto({ recipientPhone: '94412345' }));
    expect(r.code).toBe('VALIDATION_ERROR');
    expect(r.message.startsWith('Order payload is invalid.')).toBe(true);
    expect(r.message).toContain('recipientPhone');
    expect(r.message).toContain('exactly 9');
    expect(r.fields.recipientPhone).toContain('8 digits');
    expect(oms.createFromApi).not.toHaveBeenCalled();
  });

  it('lists every problem at once instead of only the first', async () => {
    const { service, oms } = setup();
    oms.resolveSkus.mockRejectedValue(
      new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Unknown SKU(s): NOPE-1',
        fields: { sku: 'Unknown SKU(s): NOPE-1' },
      }),
    );
    const r = await refusal(
      service,
      goodDto({
        requiredShipDate: ymd(-3),
        recipientName: 'Omar 123',
        recipientPhone: '94412345',
        lines: [{ sku: 'NOPE-1', quantity: 1, unitPrice: 15 }],
      }),
    );
    expect(Object.keys(r.fields).sort()).toEqual(
      ['recipientName', 'recipientPhone', 'requiredShipDate', 'sku'].sort(),
    );
    expect(r.fields.sku).toContain('NOPE-1');
    expect(r.message).toContain('4 problems');
    for (const key of Object.keys(r.fields)) expect(r.message).toContain(key);
    expect(oms.createFromApi).not.toHaveBeenCalled();
  });

  it('a duplicate SKU and a bad unit price name the line', async () => {
    const { service } = setup();
    const r = await refusal(
      service,
      goodDto({
        lines: [
          { sku: 'SKU-1', quantity: 1, unitPrice: 15 },
          { sku: 'sku-1', quantity: 1, unitPrice: 2.5 as unknown as number },
        ],
      }),
    );
    expect(r.fields.sku).toContain('line 2');
    expect(r.fields.unitPrice).toContain('line 2');
  });

  it('only the missing-field kind keeps the "incomplete" headline', async () => {
    const { service } = setup();
    const r = await refusal(
      service,
      goodDto({ address: { governorate: 'حلب', city: 'أتارب', neighborhood: '  ' } }),
    );
    expect(r.message.startsWith('Order payload is incomplete.')).toBe(true);
    expect(r.fields['address.neighborhood']).toBeDefined();
  });

  it('an unknown governorate keeps the address headline and field', async () => {
    const { service } = setup();
    const r = await refusal(
      service,
      goodDto({ address: { governorate: 'Atlantis', city: 'x', neighborhood: 'y' } }),
    );
    expect(r.message.startsWith('Delivery address is invalid.')).toBe(true);
    expect(r.fields['address.governorate'] ?? r.fields.governorate).toBeDefined();
  });

  it('a repeated externalOrderId still returns the existing order before any validation (idempotency)', async () => {
    const { service, oms } = setup();
    oms.findByExternalReference.mockResolvedValue({ id: 'oms-old' });
    oms.findOne.mockResolvedValue({ id: 'oms-old', orderNumber: 'OMS-OLD', status: 'draft', lines: [] });
    const out = await service.create(client, goodDto({ recipientPhone: '94412345' }));
    expect(out.idempotentReplay).toBe(true);
  });

  it('a valid order is still created', async () => {
    const { service, oms } = setup();
    const out = await service.create(client, goodDto());
    expect(out.idempotentReplay).toBe(false);
    expect(oms.createFromApi).toHaveBeenCalledTimes(1);
  });
});

describe('D-159 a prepaid API order has no amount', () => {
  const noPrice = [{ sku: 'SKU-1', quantity: 1 }] as ExternalCreateOmsOrderDto['lines'];

  it('Prepaid without unitPrice is accepted and no price is invented', async () => {
    const { service, oms } = setup();
    await service.create(client, goodDto({ paymentMethod: 'PREPAID', lines: noPrice }));
    expect(oms.createFromApi.mock.calls[0][1].lines[0].unitPrice).toBeUndefined();
  });

  it.each(['COD', 'CREDIT'] as const)('%s without unitPrice is refused, naming the field', async (paymentMethod) => {
    const { service, oms } = setup();
    const r = await refusal(service, goodDto({ paymentMethod, lines: noPrice }));
    expect(r.fields.unitPrice).toContain('line 1');
    expect(oms.createFromApi).not.toHaveBeenCalled();
  });

  it('a wrong unitPrice is refused on Prepaid too', async () => {
    const { service } = setup();
    const lines = [{ sku: 'SKU-1', quantity: 1, unitPrice: -1 }];
    expect((await refusal(service, goodDto({ paymentMethod: 'PREPAID', lines }))).fields.unitPrice).toContain('line 1');
  });
});

describe('D-167 an API order names its currency', () => {
  const lira = () => {
    const x = setup();
    x.oms.newOrderCurrency.mockResolvedValue('SYP_NEW');
    return x;
  };
  const send = (over: object) => goodDto(over as Partial<ExternalCreateOmsOrderDto>);

  it.each([[undefined], [null], [''], ['USD']])('on lira, %j is refused and the answer says exactly what to send', async (currency) => {
    const { service, oms } = lira();
    const r = await refusal(service, send({ currency }));
    expect(r.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(r.fields)).toEqual(['currency']);
    expect(r.fields.currency).toContain('"currency": "SYP"');
    expect(r.fields.currency).toMatch(/new Syrian pounds/);
    expect(oms.createFromApi).not.toHaveBeenCalled();
  });

  it.each([['SYP_OLD'], ['EUR'], [5], [{}]])('%j is not a currency of ours, whatever the switch says', async (currency) => {
    for (const { service, oms } of [setup(), lira()]) {
      const r = await refusal(service, send({ currency }));
      expect(r.fields.currency).toMatch(/Send "currency": "(USD|SYP)"/);
      expect(r.message).not.toMatch(/SYP_NEW/);
      expect(oms.createFromApi).not.toHaveBeenCalled();
    }
  });

  it('on dollars a lira order is refused too: its prices would be read as dollars', async () => {
    const { service } = setup();
    expect((await refusal(service, send({ currency: 'SYP' }))).fields.currency).toContain('"currency": "USD"');
  });

  it('a missing currency, a bad phone and a broken total come in one answer', async () => {
    const { service } = lira();
    const r = await refusal(service, send({ recipientPhone: '94412345', lines: [{ sku: 'SKU-1', quantity: 0.333, unitPrice: 1500 }] }));
    expect(Object.keys(r.fields).sort()).toEqual(['currency', 'recipientPhone', 'unitPrice']);
    expect(r.fields.unitPrice).toMatch(/499\.5/);
  });

  it.each([['USD', undefined, 'USD'], ['USD', 'USD', 'USD'], ['SYP_NEW', 'SYP', 'SYP'], ['SYP_NEW', 'SYP_NEW', 'SYP']])(
    'switch on %s, sent %j: accepted as %s',
    async (current, currency, saved) => {
      const { service, oms } = setup();
      oms.newOrderCurrency.mockResolvedValue(current);
      await service.create(client, send({ currency }));
      expect(oms.createFromApi.mock.calls[0][1].currency).toBe(saved);
    },
  );

  it('the switch moves while the order is on its way: the same clear answer, not another code', async () => {
    const { service, oms } = setup();
    oms.createFromApi.mockRejectedValue(new BadRequestException({ code: 'ORDER_CURRENCY_CHANGED', message: 'x' }));
    oms.newOrderCurrency.mockResolvedValueOnce('USD').mockResolvedValue('SYP_NEW');
    const r = await refusal(service, send({}));
    expect([r.code, Object.keys(r.fields)]).toEqual(['VALIDATION_ERROR', ['currency']]);
    expect(r.fields.currency).toContain('"currency": "SYP"');
  });

  it('the documentation shows the currency of now, in the example and in the fields', () => {
    for (const [now, code] of [['USD', 'USD'], ['SYP_NEW', 'SYP']] as const) {
      const docs = canonicalApiDocs('oms' as never, now);
      expect(JSON.parse(docs.bodyExample).currency).toBe(code);
      expect(JSON.parse(docs.responseExample).data.currency).toBe(code);
      expect(docs.fields.find((f) => f.name === 'currency')?.required).toMatch(now === 'USD' ? /^No/ : /^Yes/);
      const all = JSON.stringify(docs);
      expect(all).not.toMatch(/SYP_NEW|always USD/);
      if (now === 'SYP_NEW') expect(all).not.toMatch(/USD|dollar/i);
    }
  });
});

describe('the API documentation (PDF) says which address parts are required', () => {
  // Page 1 called the neighborhood optional while the API refused every order without it.
  it('page 1 of the API documentation agrees with the field table and with the API', async () => {
    const template = readFileSync(resolve(__dirname, '../../../pdf/templates/api-docs.html'), 'utf8');
    const paragraph = /<p>Address:[^]*?<\/p>/.exec(template)?.[0] ?? '';
    expect(paragraph).toMatch(/Governorate, City\/Area and Neighborhood are required/);
    expect(paragraph).toMatch(/Street is optional/);
    expect(paragraph).not.toMatch(/Neighborhood[^.]*optional/i);

    const field = canonicalApiDocs('oms' as never).fields.find((f) => f.name === 'address.*');
    expect(field?.required).toMatch(/governorate, city, neighborhood\); street is optional/);

    const address = { governorate: 'دمشق', city: 'المزة', neighborhood: 'المزة فيلات شرقية' };
    const refused = async (value: object) =>
      (await validate(plainToInstance(ExternalOmsAddressDto, value))).map((e) => e.property);
    expect(await refused(address)).toEqual([]);
    expect(await refused({ ...address, neighborhood: '' })).toEqual(['neighborhood']);
  });
});
