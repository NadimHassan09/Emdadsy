import { SenaExpressAdapter } from './sena-express.adapter';
import { SenaApiError, SenaExpressHttpClient } from './sena-express.http-client';
import {
  SenaDeliveryZone,
  SenaShipment,
} from './sena-express.types';
import {
  ShippingCreateShipmentInput,
  ShippingCredentials,
  ShippingQuoteInput,
} from '../../shipping-provider.interface';

describe('SenaExpressAdapter', () => {
  let adapter: SenaExpressAdapter;
  let mockHttpClient: jest.Mocked<SenaExpressHttpClient>;
  const credentials: ShippingCredentials = {
    username: 'test-sena-api-key',
    password: 'N/A',
  };

  beforeEach(() => {
    mockHttpClient = {
      get: jest.fn(),
      post: jest.fn(),
      put: jest.fn(),
      delete: jest.fn(),
    } as any;

    adapter = new SenaExpressAdapter(mockHttpClient);
  });

  describe('testConnection', () => {
    it('returns ok: true when zones endpoint succeeds', async () => {
      const zones: SenaDeliveryZone[] = [
        {
          id: 2,
          name: 'الإمارات',
          zone_code: 'UAE',
          display_name: 'United Arab Emirates - Dubai',
          warehouse_id: 3,
          warehouse_name: 'UAE warehouse',
          country: 'United Arab Emirates',
          delivery_price: 25,
        },
      ];
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { zones } });

      const result = await adapter.testConnection(credentials);
      expect(result.ok).toBe(true);
      expect(result.message).toContain('SENA Express connection OK');
      expect(mockHttpClient.get).toHaveBeenCalledWith('zones', credentials);
    });

    it('returns ok: false with friendly error message when unauthorized', async () => {
      mockHttpClient.get.mockRejectedValueOnce(
        new SenaApiError('Unauthorized / Invalid API key', 401),
      );

      const result = await adapter.testConnection(credentials);
      expect(result.ok).toBe(false);
      expect(result.message).toContain('Check your SENA API Key');
    });
  });

  describe('getQuote and getServiceOptions', () => {
    const quoteInput: ShippingQuoteInput = {
      city: 'Dubai',
      receiverLat: 25.2,
      receiverLng: 55.27,
      weightKg: 2,
      packageType: 'box',
      deliveryType: 'address',
      pickupType: 'address',
      currency: 'AED',
    };

    const zones: SenaDeliveryZone[] = [
      {
        id: 2,
        name: 'الإمارات',
        zone_code: 'UAE',
        display_name: 'United Arab Emirates - Dubai',
        warehouse_id: 3,
        warehouse_name: 'UAE warehouse',
        country: 'United Arab Emirates',
        delivery_price: 25,
      },
    ];

    it('returns service options matching destination zone', async () => {
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { zones } });

      const options = await adapter.getServiceOptions(credentials, quoteInput);
      expect(options).toHaveLength(1);
      expect(options[0].price).toBe(25);
      // Sena prices in its merchant account currency (USD), whatever currency the request names.
      expect(options[0].currency).toBe('USD');
      expect(options[0].serviceId).toBe('SENA_EXPRESS:2');
      expect(options[0].providerName).toBe('شركة سينا (SENA Express)');
    });

    // Owner 2026-12-12: Sena's price was shown as "3.8 new SYP" (and ranked cheapest) because the adapter
    // labelled it with the requested currency, falling back to SYP. Sena's dashboard shows the account in USD.
    it('labels Sena prices USD even when no currency or a pound is requested', async () => {
      for (const currency of [undefined, 'SYP', 'SYP_NEW']) {
        mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { zones } });
        const options = await adapter.getServiceOptions(credentials, { ...quoteInput, currency });
        expect(options[0]).toMatchObject({ price: 25, currency: 'USD' });
      }
    });

    it("uses the currency Sena returns on the zone when it has one", async () => {
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { zones: [{ ...zones[0], delivery_price: 3.8, currency: 'usd' }] } });
      const usd = await adapter.getServiceOptions(credentials, { ...quoteInput, currency: 'SYP' });
      expect(usd[0]).toMatchObject({ price: 3.8, currency: 'USD' });
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { zones: [{ ...zones[0], currency: 'AED' }] } });
      const aed = await adapter.getServiceOptions(credentials, quoteInput);
      expect(aed[0].currency).toBe('AED');
    });

    it('labels the no-zone fallback option USD too', async () => {
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { zones: [] } });
      const options = await adapter.getServiceOptions(credentials, { ...quoteInput, currency: undefined });
      expect(options[0].currency).toBe('USD');
    });

    it('returns best quote via getQuote', async () => {
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { zones } });

      const quote = await adapter.getQuote(credentials, quoteInput);
      expect(quote.price).toBe(25);
      expect(quote.serviceId).toBe('SENA_EXPRESS:2');
    });
  });

  describe('createShipment', () => {
    const createInput: ShippingCreateShipmentInput = {
      reference: 'ORD-100',
      pickup: {
        name: 'Warehouse Sender',
        phoneCountry: '963',
        phoneLocal: '911223344',
        city: 'Damascus',
        address: 'Al-Mazzeh Hwy',
      },
      receiver: {
        name: 'Customer Test',
        phoneCountry: '971',
        phoneLocal: '501234567',
        city: 'Dubai',
        address: 'Deira Street 4',
        lat: 25.2,
        lng: 55.27,
      },
      packageType: 'box',
      weightKg: 2.5,
      deliveryType: 'address',
      pickupType: 'address',
      payer: 'sender',
      codAmount: 150,
      currency: 'AED',
      contents: 'Electronics',
    };

    const zones: SenaDeliveryZone[] = [
      {
        id: 2,
        name: 'الإمارات',
        zone_code: 'UAE',
        display_name: 'United Arab Emirates - Dubai',
        warehouse_id: 3,
        warehouse_name: 'UAE warehouse',
        country: 'United Arab Emirates',
        delivery_price: 25,
      },
    ];

    it('creates shipment successfully and returns awb & trackingNumber', async () => {
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { zones } });

      const senaShipment: SenaShipment = {
        id: 6676,
        shipment_number: '260080555944',
        reference: 'ORD-100',
        shipment_reference: 'SE0wAkUx4',
        merchant_reference: 'ORD-100',
        fulfillment_type: 'merchant_prepared',
        tracking_url: 'https://syria.sena-express.com/shipments_tracking/260080555944',
        status: 'pending',
        public_status: 'قيد الانتظار',
        idempotent: false,
      };
      mockHttpClient.post.mockResolvedValueOnce({ status: 'success', data: { shipment: senaShipment } });

      const result = await adapter.createShipment(credentials, createInput);
      expect(result.awb).toBe('260080555944');
      expect(result.trackingNumber).toBe('260080555944');
      expect(result.raw).toEqual(senaShipment);
    });

    it('handles idempotent: true duplicate response safely', async () => {
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { zones } });

      const senaShipment: SenaShipment = {
        id: 6676,
        shipment_number: '260080555944',
        reference: 'ORD-100',
        shipment_reference: 'SE0wAkUx4',
        status: 'customer_confirmed',
        public_status: 'تم تأكيد العميل',
        idempotent: true,
      };
      mockHttpClient.post.mockResolvedValueOnce({ status: 'success', data: { shipment: senaShipment } });

      const result = await adapter.createShipment(credentials, createInput);
      expect(result.awb).toBe('260080555944');
      expect((result.raw as SenaShipment).idempotent).toBe(true);
    });

    // Live sandbox 2026-12-12: after a cancel, sending OMS-2026-00278 again returned the cancelled
    // TEST-261212-ADB56618 (idempotent: true), and EMDAD stored it as a new live shipment.
    it('a cancelled shipment returned for our reference is not reused: sends again as <ref>-R2', async () => {
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { zones } });
      const cancelledOld: SenaShipment = { id: 1, shipment_number: 'OLD-1', reference: 'ORD-100', status: 'cancelled', idempotent: true };
      const fresh: SenaShipment = { id: 2, shipment_number: 'NEW-2', reference: 'ORD-100-R2', status: 'pending', idempotent: false };
      mockHttpClient.post
        .mockResolvedValueOnce({ status: 'success', data: { shipment: cancelledOld } })
        .mockResolvedValueOnce({ status: 'success', data: { shipment: fresh } });

      const result = await adapter.createShipment(credentials, createInput);
      expect(result.awb).toBe('NEW-2');
      const refs = mockHttpClient.post.mock.calls.map((c: unknown[]) => (c[2] as { reference?: string }).reference);
      expect(refs).toEqual(['ORD-100', 'ORD-100-R2']);
    });

    it('a network retry after a re-send lands on the same live -R shipment (no duplicate)', async () => {
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { zones } });
      const cancelledOld: SenaShipment = { id: 1, shipment_number: 'OLD-1', reference: 'ORD-100', status: 'cancelled', idempotent: true };
      const liveR2: SenaShipment = { id: 2, shipment_number: 'NEW-2', reference: 'ORD-100-R2', status: 'pending', idempotent: true };
      mockHttpClient.post
        .mockResolvedValueOnce({ status: 'success', data: { shipment: cancelledOld } })
        .mockResolvedValueOnce({ status: 'success', data: { shipment: liveR2 } });

      const result = await adapter.createShipment(credentials, createInput);
      expect(result.awb).toBe('NEW-2');
      expect(mockHttpClient.post).toHaveBeenCalledTimes(2);
    });

    it('gives up with a clear error when every numbered reference is a cancelled shipment', async () => {
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { zones } });
      mockHttpClient.post.mockResolvedValue({
        status: 'success',
        data: { shipment: { id: 1, shipment_number: 'X', status: 'cancelled', idempotent: true } },
      });
      await expect(adapter.createShipment(credentials, createInput)).rejects.toThrow(/cancelled/i);
    });
  });

  describe('cancelShipment (live sandbox 2026-12-12: POST /shipments/{n}/cancel exists)', () => {
    const cancelled = { status: 'success', data: { shipment: { shipment_number: '260080555944', status: 'cancelled', can_cancel: false } } };

    it('cancels through POST shipments/{n}/cancel', async () => {
      mockHttpClient.post.mockResolvedValueOnce(cancelled);
      const result = await adapter.cancelShipment(credentials, '260080555944');
      expect(result.outcome).toBe('cancelled');
      expect(mockHttpClient.post).toHaveBeenCalledWith(
        'shipments/260080555944/cancel',
        credentials,
        expect.objectContaining({ reason: expect.any(String) }),
      );
    });

    it('reports not found at the carrier on 404 shipment_not_found', async () => {
      mockHttpClient.post.mockRejectedValueOnce(
        new SenaApiError('SENA POST failed (404)', 404, { status: 'error', code: 'shipment_not_found' }),
      );
      const result = await adapter.cancelShipment(credentials, 'NOPE');
      expect(result).toMatchObject({ outcome: 'refused', errorCode: 'not_found_at_carrier' });
    });

    it('reports a refusal when Sena no longer allows the cancel (picked up)', async () => {
      mockHttpClient.post.mockRejectedValueOnce(
        new SenaApiError('SENA POST failed (422)', 422, { status: 'error', code: 'shipment_not_cancellable' }),
      );
      const result = await adapter.cancelShipment(credentials, '260080555944');
      expect(result).toMatchObject({ outcome: 'refused', errorCode: 'shipment_not_cancellable' });
    });

    it('returns retry when Sena is down, so staff can still cancel locally', async () => {
      mockHttpClient.post.mockRejectedValueOnce(new SenaApiError('SENA POST failed (503)', 503, {}));
      const result = await adapter.cancelShipment(credentials, '260080555944');
      expect(result.outcome).toBe('retry');
    });
  });

  describe('pollTracking and getTrackingHistory', () => {
    const senaShipment: SenaShipment = {
      id: 6676,
      shipment_number: '260080555944',
      reference: 'ORD-100',
      status: 'out_for_delivery',
      public_status: 'الطلب مع المندوب',
      timeline: [
        {
          status: 'pending',
          public_status: 'قيد الانتظار',
          timestamp: '2026-08-31T09:00:00Z',
        },
        {
          status: 'out_for_delivery',
          public_status: 'الطلب مع المندوب',
          timestamp: '2026-08-31T12:00:00Z',
        },
      ],
    };

    it('polls tracking correctly and maps normalized event', async () => {
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { shipment: senaShipment } });

      const event = await adapter.pollTracking(credentials, '260080555944');
      expect(event).not.toBeNull();
      expect(event?.awb).toBe('260080555944');
      expect(event?.normalizedStatus).toBe('out_for_delivery');
      expect(event?.notes).toBe('الطلب مع المندوب');
      expect(event?.reference).toBe('ORD-100');
    });

    it('returns unified tracking history with chronological timeline', async () => {
      mockHttpClient.get.mockResolvedValueOnce({ status: 'success', data: { shipment: senaShipment } });

      const result = await adapter.getTrackingHistory(credentials, '260080555944');
      expect(result).not.toBeNull();
      expect(result?.awb).toBe('260080555944');
      expect(result?.events).toHaveLength(2);
      expect(result?.events[0].title).toBe('الطلب مع المندوب');
      expect(result?.events[1].title).toBe('قيد الانتظار');
    });
  });
});
