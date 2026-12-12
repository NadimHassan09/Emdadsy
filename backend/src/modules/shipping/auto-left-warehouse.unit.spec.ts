jest.mock('./movement-sequence.db', () => ({ loadCurrentJourneyLabels: jest.fn() }));
jest.mock('./movement-entries', () => ({ recordMovementEntryInTx: jest.fn().mockResolvedValue({ id: 'mv-1' }) }));

import { recordAutoLeftWarehouseInTx } from './auto-left-warehouse';
import { recordMovementEntryInTx } from './movement-entries';
import { staffMovementLabel } from './movement-labels';
import { loadCurrentJourneyLabels } from './movement-sequence.db';

const load = loadCurrentJourneyLabels as jest.Mock;
const record = recordMovementEntryInTx as jest.Mock;

function tx() {
  return { omsOrderEvent: { create: jest.fn().mockResolvedValue({}) } };
}

const input = { omsOrderId: 'oms-1', companyId: 'c1', outboundOrderId: 'out-1', actorId: 'u1' };

describe('Owner 2026-12-12: "Left the main warehouse" is added automatically on Out for delivery', () => {
  beforeEach(() => jest.clearAllMocks());

  it('empty journey: writes one system entry (removable staff-type row) and a timeline event marked automatic', async () => {
    load.mockResolvedValue([]);
    const t = tx();
    await expect(recordAutoLeftWarehouseInTx(t as never, input)).resolves.toBe('mv-1');
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(
      t,
      expect.objectContaining({
        omsOrderId: 'oms-1',
        eventType: 'staff_entry',
        normalizedStatus: 'left_main_warehouse',
        sourceType: 'system',
        comment: null,
      }),
    );
    expect(t.omsOrderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventType: 'order.movement_entry',
        payload: expect.objectContaining({ labelKey: 'left_main_warehouse', automatic: true, movementEntryId: 'mv-1' }),
      }),
    });
  });

  it('the step is already there: nothing is written (never twice)', async () => {
    load.mockResolvedValue([staffMovementLabel('left_main_warehouse')]);
    const t = tx();
    await expect(recordAutoLeftWarehouseInTx(t as never, input)).resolves.toBeNull();
    expect(record).not.toHaveBeenCalled();
    expect(t.omsOrderEvent.create).not.toHaveBeenCalled();
  });

  it('a later step is already there: nothing is written (never goes back)', async () => {
    load.mockResolvedValue([staffMovementLabel('arrived_delivery_city')]);
    const t = tx();
    await expect(recordAutoLeftWarehouseInTx(t as never, input)).resolves.toBeNull();
    expect(record).not.toHaveBeenCalled();
  });
});
