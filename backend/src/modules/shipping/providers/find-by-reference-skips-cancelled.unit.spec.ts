/**
 * Live 2026-12-12: after a shipment is cancelled and the order is sent again, the carrier still has
 * the cancelled one under the same reference. Looking a shipment up by reference (used when a send
 * timed out) must never pick that cancelled one.
 */
import { FatihCargoAdapter } from './fatih-cargo/fatih-cargo.adapter';
import { SenaExpressAdapter } from './sena-express/sena-express.adapter';
import { SilaSyAdapter } from './sila-sy/sila-sy.adapter';

const creds = { username: 'u', password: 'p' };

describe('find shipment by reference skips cancelled shipments', () => {
  it('SENA: finds the live re-send (<ref>-R2), not the cancelled first send', async () => {
    const http = {
      get: jest.fn().mockResolvedValue({
        data: [
          { id: 1, shipment_number: 'OLD-1', reference: 'OMS-1', status: 'cancelled' },
          { id: 2, shipment_number: 'NEW-2', reference: 'OMS-1-R2', status: 'pending' },
          { id: 3, shipment_number: 'OTHER', reference: 'OMS-10', status: 'pending' },
        ],
      }),
    };
    const found = await new SenaExpressAdapter(http as never).findShipmentByReference(creds, 'OMS-1');
    expect(found?.awb).toBe('NEW-2');
  });

  it('SENA: only a cancelled one -> nothing found', async () => {
    const http = { get: jest.fn().mockResolvedValue({ data: [{ id: 1, shipment_number: 'OLD-1', reference: 'OMS-1', status: 'cancelled' }] }) };
    expect(await new SenaExpressAdapter(http as never).findShipmentByReference(creds, 'OMS-1')).toBeNull();
  });

  it('Fatih: a canceled shipment is skipped, and an unrelated first row is never taken', async () => {
    const http = {
      get: jest.fn().mockResolvedValue({
        data: [
          { id: 9, tracking_number: '111', reference: 'SOMEONE-ELSE', status: 'pending' },
          { id: 10, tracking_number: '222', reference: 'OMS-1', status: 'canceled' },
        ],
      }),
    };
    expect(await new FatihCargoAdapter(http as never).findShipmentByReference(creds, 'OMS-1')).toBeNull();
  });

  it('Sila: a cancelled cargo is skipped, and an unrelated first row is never taken', async () => {
    const http = {
      getEnvelope: jest.fn().mockResolvedValue({
        data: [
          { id: 'c-other', reference: 'SOMEONE-ELSE', status: 'pending' },
          { id: 'c-old', reference: 'OMS-1', status: 'cancelled' },
        ],
      }),
    };
    const adapter = new SilaSyAdapter(http as never);
    expect(await adapter.findShipmentByReference({ username: 'k', password: 'k' }, 'OMS-1')).toBeNull();
  });
});
