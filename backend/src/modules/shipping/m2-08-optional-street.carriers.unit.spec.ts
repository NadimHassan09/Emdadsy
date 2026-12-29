import { OmsOrderStatus } from '@prisma/client';

import { composeDestinationAddress } from '../oms/oms-order.mapper';
import { preflightCarrierShipment } from './shipping-preflight';
import {
  BABEL_EXPRESS_CODE,
  DELIVERY_JOUD_CODE,
  FATIH_CARGO_CODE,
  SENA_EXPRESS_CODE,
  SILA_SY_CODE,
} from './shipping.constants';
import { ExternalOmsService } from '../client-portal/external-api/external-oms.service';
import { ClientOmsOrdersService } from '../client-portal/oms/client-oms-orders.service';
import { ShippingGeoService } from './shipping-geo.service';
import { ClientPrincipal } from '../../common/auth/client-principal.types';
import { ExternalCreateOmsOrderDto } from '../client-portal/external-api/dto/external-create-oms-order.dto';

/**
 * M2-08 — carriers receive the order's composed address (neighbourhood, city, governorate,
 * street). With no street it must still be a clean address; Babel needs more than 10
 * characters in total. 213 real orders have no neighbourhood and no street, so their
 * address is only "city, governorate" — those must stop with a message that tells the
 * user what to add, not a raw carrier rule. No carrier is called: preflight is local.
 */

const senderAndReceiver = {
  reference: 'OMS-M208-1',
  receiverName: 'مستلم تجريبي',
  receiverPhone: '944000111',
  receiverCity: 'حمص',
  senderName: 'مستودعات إمداد',
  senderPhone: '0996003448',
  senderNeighborhood: 'الشيخ نجار',
  senderNeighborhoodId: 436,
  senderLat: 36.28,
  senderLng: 37.24,
  weightKg: 1,
  payer: 'sender' as const,
  codAmount: 0,
  codCurrency: 'USD',
  pickupType: 'address' as const,
};

function carrierAddress(parts: { neighbourhood?: string | null; street?: string | null }) {
  return composeDestinationAddress({
    addressLine1: parts.neighbourhood ?? undefined,
    district: 'حمص',
    city: 'حمص',
    addressLine2: parts.street ?? undefined,
  });
}

describe('M2-08 optional street — carrier address', () => {
  it('C1: the composed address without a street has no "null"/"undefined" text or empty parts', () => {
    for (const street of [undefined, null, '', '   ']) {
      const address = carrierAddress({ neighbourhood: 'الأرمن', street: street as string | null });
      expect(address).toBe('الأرمن, حمص, حمص');
    }
  });

  it('C1: Babel accepts an order with no street and a full location', () => {
    const address = carrierAddress({ neighbourhood: 'الأرمن', street: null });
    const result = preflightCarrierShipment({
      ...senderAndReceiver,
      providerCode: BABEL_EXPRESS_CODE,
      receiverNeighborhood: 'الأرمن',
      receiverAddress: address,
    });
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/undefined|null,\s*حمص/);
  });

  it('C3: Babel accepts a 3-character street with a full location', () => {
    const address = carrierAddress({ neighbourhood: 'الأرمن', street: 'ش 5' });
    const result = preflightCarrierShipment({
      ...senderAndReceiver,
      providerCode: BABEL_EXPRESS_CODE,
      receiverNeighborhood: 'الأرمن',
      receiverAddress: address,
    });
    expect(result.ok).toBe(true);
  });

  it('C2: Babel still stops an order with no neighbourhood and no street, and says what to add', () => {
    const address = composeDestinationAddress({ district: 'حلب', city: 'حلب' }); // "حلب, حلب" — 8 characters
    const result = preflightCarrierShipment({
      ...senderAndReceiver,
      providerCode: BABEL_EXPRESS_CODE,
      receiverCity: 'حلب',
      receiverNeighborhood: null,
      receiverAddress: address,
    });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toMatch(/neighbo|street|الحي|الشارع/i);
  });

  it.each([SILA_SY_CODE, SENA_EXPRESS_CODE, DELIVERY_JOUD_CODE, FATIH_CARGO_CODE])(
    'C4: %s accepts an order with no street',
    (code) => {
      const address = carrierAddress({ neighbourhood: 'الأرمن', street: null });
      const result = preflightCarrierShipment({
        ...senderAndReceiver,
        providerCode: code,
        receiverNeighborhood: 'الأرمن',
        receiverAddress: address,
      });
      expect(result.ok).toBe(true);
      expect(JSON.stringify(result)).not.toMatch(/undefined/);
    },
  );
});

describe('M2-08 optional street — external API create', () => {
  const client: ClientPrincipal = {
    id: 'user-1',
    companyId: 'company-1',
    companyName: 'Company 1',
    fullName: 'Client Admin',
    role: 'client_admin',
    email: 'client@example.com',
  };

  let oms: { findByExternalReference: jest.Mock; resolveSkus: jest.Mock; createFromApi: jest.Mock; confirm: jest.Mock; newOrderCurrency: jest.Mock };
  let service: ExternalOmsService;

  beforeEach(() => {
    oms = {
      newOrderCurrency: jest.fn().mockResolvedValue('USD'),
      findByExternalReference: jest.fn().mockResolvedValue(null),
      resolveSkus: jest.fn().mockResolvedValue(new Map([['SKU-1', 'p-1']])),
      createFromApi: jest.fn().mockResolvedValue({
        id: 'oms-order-1',
        orderNumber: 'ORD-1001',
        status: OmsOrderStatus.waiting_for_confirmation,
        subtotal: 3000,
        codAmount: 3000,
        lines: [],
      }),
      confirm: jest.fn(),
    };
    const geo = {
      lookupBoundary: jest.fn().mockResolvedValue(null),
      containsPoint: jest.fn().mockReturnValue(false),
      findGovernorateByName: jest.fn().mockResolvedValue(null),
      findCityByName: jest.fn().mockResolvedValue(null),
    };
    service = new ExternalOmsService(
      oms as unknown as ClientOmsOrdersService,
      geo as unknown as ShippingGeoService,
    );
  });

  function dto(street: unknown): ExternalCreateOmsOrderDto {
    const address: Record<string, unknown> = { governorate: 'حلب', city: 'أتارب', neighborhood: 'أرناز' };
    if (street !== undefined) address.street = street;
    return {
      externalOrderId: 'SHOP-M208',
      requiredShipDate: '2099-01-15',
      recipientName: 'Omar Khaled',
      countryCode: '963',
      recipientPhone: '944123456',
      paymentMethod: 'COD',
      address,
      lines: [{ sku: 'SKU-1', quantity: 2, unitPrice: 1500 }],
    } as unknown as ExternalCreateOmsOrderDto;
  }

  it.each([
    ['missing', undefined, null],
    ['null', null, null],
    ['empty', '', null],
    ['spaces only', '   ', null],
    ['short', ' 5 ', '5'],
  ])('A1–A3: a %s street creates the order', async (_label, street, stored) => {
    await service.create(client, dto(street));
    expect(oms.createFromApi).toHaveBeenCalledTimes(1);
    expect(oms.createFromApi.mock.calls[0][1].addressLine2 ?? null).toBe(stored);
  });
});
