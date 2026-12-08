import { WarehouseTaskStatus, WarehouseTaskType } from '@prisma/client';

import { WorkflowOrchestrationService } from './workflow-orchestration.service';

describe('D-138 A2.3: a second dispatch task after a re-ship rollback', () => {
  const completedAt = new Date('2026-12-01T10:00:00Z');

  function setup(opts: { existing: object | null; rollbackEvent: boolean }) {
    const tx: any = {
      warehouseTask: {
        findFirst: jest.fn().mockResolvedValue(opts.existing),
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
      },
      omsOrderEvent: { findFirst: jest.fn().mockResolvedValue(opts.rollbackEvent ? { id: 'ev' } : null) },
      workflowNode: { create: jest.fn().mockResolvedValue({ id: 'n2' }), aggregate: jest.fn().mockResolvedValue({ _max: { sequence: 4 } }) },
      workflowInstance: { findUnique: jest.fn().mockResolvedValue({ warehouseId: 'w1' }) },
      location: { findFirst: jest.fn().mockResolvedValue({ id: 'pack1' }) },
    };
    return { tx, service: new WorkflowOrchestrationService({} as never) };
  }
  const done = { id: 't1', status: WarehouseTaskStatus.completed, completedAt, updatedAt: completedAt };

  it('without a rollback a completed dispatch still means nothing to enqueue', async () => {
    const { tx, service } = setup({ existing: done, rollbackEvent: false });
    await service.enqueueDispatchTaskIfNeeded(tx, 'wf1', 'ob1');
    expect(tx.warehouseTask.create).not.toHaveBeenCalled();
  });

  it('after a "return.rollback_to_ready_to_ship" newer than the dispatch a new dispatch task is created, flagged reship, without a pick binding', async () => {
    const { tx, service } = setup({ existing: done, rollbackEvent: true });
    await service.enqueueDispatchTaskIfNeeded(tx, 'wf1', 'ob1');
    expect(tx.omsOrderEvent.findFirst.mock.calls[0][0].where).toMatchObject({
      eventType: 'return.rollback_to_ready_to_ship',
      createdAt: { gt: completedAt },
      omsOrder: { outboundOrderId: 'ob1' },
    });
    expect(tx.warehouseTask.create).toHaveBeenCalledTimes(1);
    const data = tx.warehouseTask.create.mock.calls[0][0].data;
    expect(data.taskType).toBe(WarehouseTaskType.dispatch);
    expect(data.status).toBe(WarehouseTaskStatus.pending);
    expect(data.payload).toMatchObject({ outbound_order_id: 'ob1', reship: true });
    expect(data.payload).not.toHaveProperty('pick_task_id');
  });

  it('an open dispatch task is never doubled, even after a rollback', async () => {
    const { tx, service } = setup({ existing: { id: 't2', status: WarehouseTaskStatus.pending }, rollbackEvent: true });
    await service.enqueueDispatchTaskIfNeeded(tx, 'wf1', 'ob1');
    expect(tx.warehouseTask.create).not.toHaveBeenCalled();
  });
});
