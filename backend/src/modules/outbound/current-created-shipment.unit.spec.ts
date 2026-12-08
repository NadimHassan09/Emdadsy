import { CarrierShipmentStatus } from '@prisma/client';

import { currentCreatedShipment } from './current-created-shipment';

describe('D-138: the current created carrier shipment ignores superseded ones', () => {
  it('returns the created, not superseded shipment', () => {
    const rows = [
      { id: 'old', status: CarrierShipmentStatus.created, supersededAt: new Date('2026-12-01') },
      { id: 'new', status: CarrierShipmentStatus.created, supersededAt: null },
    ];
    expect(currentCreatedShipment(rows)?.id).toBe('new');
  });

  it('a shipment superseded by the re-ship rollback is not current (ship again is not blocked, and it never counts as sent)', () => {
    const rows = [{ id: 'old', status: CarrierShipmentStatus.created, supersededAt: new Date() }];
    expect(currentCreatedShipment(rows)).toBeUndefined();
  });

  it('a non-created shipment is not current', () => {
    expect(currentCreatedShipment([{ id: 'x', status: CarrierShipmentStatus.failed, supersededAt: null }])).toBeUndefined();
  });

  it('no shipments gives undefined', () => {
    expect(currentCreatedShipment(undefined)).toBeUndefined();
    expect(currentCreatedShipment([])).toBeUndefined();
  });
});
