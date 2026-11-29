import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';

import { CreateOmsOrderDto, UpdateOmsOrderDto } from './dto/oms-order.dto';
import { CreateClientOmsOrderDto } from '../client-portal/oms/dto/create-client-oms-order.dto';
import { UpdateClientOmsOrderDto } from '../client-portal/oms/dto/update-client-oms-order.dto';
import { ExternalCreateOmsOrderDto } from '../client-portal/external-api/dto/external-create-oms-order.dto';

/**
 * M2-08 — the street / detailed address is optional in every channel.
 *
 * Real data (local production copy): 3,119 orders have no street, 1,071 have a 1–10
 * character street ("5", "شارع 3"), 55 have line breaks, 211 use Arabic digits.
 * None of these may be refused because of the street. Length limits that protect
 * carriers (external API max 200) stay.
 */

const BLANK_STREETS: Array<[string, unknown]> = [
  ['missing', undefined],
  ['null', null],
  ['empty string', ''],
  ['spaces only', '     '],
  ['tab and newline only', '\t\n  '],
];

const SHORT_STREETS = ['5', 'شارع 3', '-', 'بناء ٤', 'abc'];

const OTHER_REAL_STREETS = [
  'شارع فايز منصور - بناء 14 طابق 2',
  'شارع ٢٣ - بناء ١٢ - طابق ٣', // Arabic digits
  'Al-Jalaa St. 🏠 near the mosque', // emoji
  'شارع النيل\nبناء الوفاء\nطابق 2', // multi-line, as pasted from WhatsApp
];

function streetErrors(errors: ValidationError[], property = 'addressLine2'): ValidationError[] {
  return errors.filter((e) => e.property === property);
}

function nestedStreetErrors(errors: ValidationError[]): ValidationError[] {
  const address = errors.find((e) => e.property === 'address');
  return (address?.children ?? []).filter((c) => c.property === 'street');
}

function withStreet<T extends Record<string, unknown>>(base: T, key: string, value: unknown) {
  const copy: Record<string, unknown> = { ...base };
  if (value === undefined) delete copy[key];
  else copy[key] = value;
  return copy;
}

const adminCreate = {
  companyId: 'co-1',
  requiredShipDate: '2099-01-15',
  recipientName: 'سامر الحلبي',
  recipientPhone: '0944123456',
  city: 'دمشق',
  district: 'دمشق',
  addressLine1: 'حي الروضة - دمشق',
  addressLine2: 'شارع فايز منصور - بناء 14 طابق 2',
  paymentMethod: 'COD',
  lines: [{ productId: 'prod-1', requestedQuantity: 2, unitPrice: 500 }],
};

const clientCreate = {
  requiredShipDate: '2099-01-15',
  recipientName: 'Ahmad Mohamad',
  recipientPhone: '+963944123456',
  city: 'دمشق',
  district: 'دمشق',
  addressLine1: 'حي الروضة - دمشق',
  addressLine2: 'Al-Jalaa Street, Building 14, Floor 3',
  paymentMethod: 'COD',
  lines: [{ productId: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', requestedQuantity: 5, unitPrice: 10 }],
};

const externalCreate = {
  externalOrderId: 'SHOP-12345',
  requiredShipDate: '2099-01-15',
  recipientName: 'محمد أحمد',
  countryCode: '963',
  recipientPhone: '944123456',
  paymentMethod: 'COD',
  address: {
    governorate: 'حلب',
    city: 'أتارب',
    neighborhood: 'أرناز',
    street: 'Al-Mutanabbi Street, Building 4, Floor 2',
  },
  lines: [{ sku: 'SKU-100', quantity: 2, unitPrice: 10 }],
};

type Channel = {
  name: string;
  check: (street: unknown) => Promise<ValidationError[]>;
};

const channels: Channel[] = [
  {
    name: 'admin create (CreateOmsOrderDto)',
    check: async (s) =>
      streetErrors(await validate(plainToInstance(CreateOmsOrderDto, withStreet(adminCreate, 'addressLine2', s)))),
  },
  {
    name: 'admin edit (UpdateOmsOrderDto)',
    check: async (s) =>
      streetErrors(await validate(plainToInstance(UpdateOmsOrderDto, withStreet({}, 'addressLine2', s)))),
  },
  {
    name: 'client create (CreateClientOmsOrderDto)',
    check: async (s) =>
      streetErrors(
        await validate(plainToInstance(CreateClientOmsOrderDto, withStreet(clientCreate, 'addressLine2', s))),
      ),
  },
  {
    name: 'client edit (UpdateClientOmsOrderDto)',
    check: async (s) =>
      streetErrors(await validate(plainToInstance(UpdateClientOmsOrderDto, withStreet({}, 'addressLine2', s)))),
  },
  {
    name: 'external API (ExternalCreateOmsOrderDto.address.street)',
    check: async (s) =>
      nestedStreetErrors(
        await validate(
          plainToInstance(ExternalCreateOmsOrderDto, {
            ...externalCreate,
            address: withStreet(externalCreate.address, 'street', s),
          }),
        ),
      ),
  },
];

describe('M2-08 optional street — request validation in every channel', () => {
  describe.each(channels)('$name', ({ check }) => {
    it.each(BLANK_STREETS)('A1/A2: accepts a %s street', async (_label, street) => {
      expect(await check(street)).toHaveLength(0);
    });

    it.each(SHORT_STREETS)('A3: accepts the short street %j', async (street) => {
      expect(await check(street)).toHaveLength(0);
    });

    it.each(OTHER_REAL_STREETS)('A4–A6: accepts the street %j', async (street) => {
      expect(await check(street)).toHaveLength(0);
    });

    it('E1: still refuses a street that is not text', async () => {
      expect((await check(12345)).length).toBeGreaterThan(0);
    });
  });

  it('A8: external API still refuses a street over 200 characters', async () => {
    const errors = await validate(
      plainToInstance(ExternalCreateOmsOrderDto, {
        ...externalCreate,
        address: { ...externalCreate.address, street: 'ش'.repeat(201) },
      }),
    );
    expect(nestedStreetErrors(errors).length).toBeGreaterThan(0);
  });

  it('E1: client create still requires governorate, city and neighbourhood', async () => {
    for (const key of ['city', 'district', 'addressLine1']) {
      const payload: Record<string, unknown> = { ...clientCreate, addressLine2: undefined };
      delete payload[key];
      const errors = await validate(plainToInstance(CreateClientOmsOrderDto, payload));
      expect(errors.some((e) => e.property === key)).toBe(true);
    }
  });

  it('E1: external API still requires the neighbourhood', async () => {
    const errors = await validate(
      plainToInstance(ExternalCreateOmsOrderDto, {
        ...externalCreate,
        address: { governorate: 'حلب', city: 'أتارب', street: '' },
      }),
    );
    const address = errors.find((e) => e.property === 'address');
    expect((address?.children ?? []).some((c) => c.property === 'neighborhood')).toBe(true);
  });
});
