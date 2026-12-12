/**
 * Live 2026-12-12: Fatih's GET /shipments/{x} and POST /shipments/{x}/cancel accept only Fatih's
 * internal id (353460), but we store the tracking number (5018004), so every poll and cancel answered
 * 404 "shipment_not_found". The adapter now finds the id through GET /shipments?tracking_number=.
 */
import { FatihApiError } from './fatih-cargo.http-client';
import { FatihCargoAdapter } from './fatih-cargo.adapter';

const creds = { username: 'u', password: 'p' };
const shipment = (status = 'pending') => ({
  id: 353460,
  tracking_number: '5018004',
  reference: 'EMDAD-TEST-FATIH-1',
  status,
  shipping_fee: { amount: 3, currency: 'USD' },
});

function fakeHttp() {
  const calls: string[] = [];
  const http = {
    calls,
    get: jest.fn(async (path: string, _c: unknown, query?: Record<string, unknown>) => {
      calls.push(`GET ${path}${query ? '?' + new URLSearchParams(query as Record<string, string>).toString() : ''}`);
      if (path === 'shipments/353460') return { data: shipment() };
      if (path === 'shipments' && query?.tracking_number === '5018004') return { data: [shipment()] };
      if (path === 'shipments') return { data: [] };
      throw new FatihApiError('Fatih Cargo GET failed (404)', 404, { error: { code: 'shipment_not_found' } });
    }),
    post: jest.fn(async (path: string) => {
      calls.push(`POST ${path}`);
      if (path === 'shipments/353460/cancel') return { data: shipment('canceled') };
      throw new FatihApiError('Fatih Cargo POST failed (404)', 404, { error: { code: 'shipment_not_found' } });
    }),
  };
  return http;
}

describe('Fatih: tracking number -> internal id', () => {
  it('polls a shipment stored by its tracking number', async () => {
    const http = fakeHttp();
    const adapter = new FatihCargoAdapter(http as never);
    const event = await adapter.pollTracking(creds, '5018004');
    expect(event).toMatchObject({ awb: '5018004', originalCarrierStatus: 'pending' });
    expect(http.calls).toContain('GET shipments?tracking_number=5018004');
  });

  it('cancels with the internal id when given the tracking number', async () => {
    const http = fakeHttp();
    const adapter = new FatihCargoAdapter(http as never);
    const res = await adapter.cancelShipment(creds, '5018004');
    expect(res.outcome).toBe('cancelled');
    expect(http.calls).toContain('POST shipments/353460/cancel');
  });

  it('reports "not found at the carrier" when Fatih has no such shipment at all', async () => {
    const http = fakeHttp();
    const adapter = new FatihCargoAdapter(http as never);
    const res = await adapter.cancelShipment(creds, '9999999');
    expect(res).toMatchObject({ outcome: 'refused', errorCode: 'not_found_at_carrier' });
  });

  it('a shipment already cancelled at Fatih is "already cancelled", with no second cancel call', async () => {
    const http = fakeHttp();
    http.get.mockImplementation(async (path: string, _c: unknown, query?: Record<string, unknown>) => {
      if (path === 'shipments' && query?.tracking_number === '5018004') return { data: [shipment('canceled')] };
      throw new FatihApiError('Fatih Cargo GET failed (404)', 404, {});
    });
    const adapter = new FatihCargoAdapter(http as never);
    const res = await adapter.cancelShipment(creds, '5018004');
    expect(res.outcome).toBe('already_cancelled');
    expect(http.post).not.toHaveBeenCalled();
  });
});
