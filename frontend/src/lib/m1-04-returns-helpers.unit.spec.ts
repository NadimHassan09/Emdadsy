import { describe, expect, it } from 'vitest';

import {
  canCancelReturnOrder,
  resolveReturnDetailActionState,
  resolveActiveReturnProcessLine,
  validateNewReturnForm,
} from './m1-04-returns-helpers';

describe('M1-04 Outbound Order Returns frontend helpers', () => {
  it('validates new return modal inputs including lot-tracked products and remaining quota', () => {
    expect(
      validateNewReturnForm({
        companyId: '',
        warehouseId: 'wh-1',
        outboundId: '',
        lines: [{ productId: 'p1', outboundOrderLineId: '', lotId: '', expectedQuantity: '1' }],
        productTrackingById: new Map(),
        quotaByOutboundLineId: new Map(),
      }),
    ).toEqual({ ok: false, errorCode: 'missing_company' });

    expect(
      validateNewReturnForm({
        companyId: 'c1',
        warehouseId: 'wh-1',
        outboundId: '',
        lines: [{ productId: 'p-lot', outboundOrderLineId: '', lotId: '', expectedQuantity: '1' }],
        productTrackingById: new Map([['p-lot', 'lot']]),
        quotaByOutboundLineId: new Map(),
      }),
    ).toEqual({ ok: false, errorCode: 'missing_lot' });

    expect(
      validateNewReturnForm({
        companyId: 'c1',
        warehouseId: 'wh-1',
        outboundId: '',
        lines: [{ productId: 'p-lot', outboundOrderLineId: '', lotId: 'lot-1', expectedQuantity: '2' }],
        productTrackingById: new Map([['p-lot', 'lot']]),
        quotaByOutboundLineId: new Map(),
      }),
    ).toEqual({
      ok: true,
      lines: [{ productId: 'p-lot', lotId: 'lot-1', expectedQuantity: 2 }],
    });

    // Rejects duplicate products on manual return instead of silently ignoring
    expect(
      validateNewReturnForm({
        companyId: 'c1',
        warehouseId: 'wh-1',
        outboundId: '',
        lines: [
          { productId: 'p1', outboundOrderLineId: '', lotId: '', expectedQuantity: '1' },
          { productId: 'p1', outboundOrderLineId: '', lotId: '', expectedQuantity: '2' },
        ],
        productTrackingById: new Map(),
        quotaByOutboundLineId: new Map(),
      }),
    ).toEqual({ ok: false, errorCode: 'duplicate_line' });

    // Rejects qty exceeding remaining quota on outbound return
    expect(
      validateNewReturnForm({
        companyId: 'c1',
        warehouseId: 'wh-1',
        outboundId: 'ob-1',
        lines: [{ productId: 'p1', outboundOrderLineId: 'obl-1', lotId: '', expectedQuantity: '3' }],
        productTrackingById: new Map(),
        quotaByOutboundLineId: new Map([['obl-1', 1]]),
      }),
    ).toEqual({ ok: false, errorCode: 'exceeds_quota' });
  });

  it('allows cancelling draft and confirmed returns only when receivedQuantity is 0', () => {
    expect(canCancelReturnOrder('draft', [{ receivedQuantity: '0' }])).toBe(true);
    expect(canCancelReturnOrder('confirmed', [{ receivedQuantity: '0' }])).toBe(true);
    expect(canCancelReturnOrder('confirmed', [{ receivedQuantity: '1' }])).toBe(false);
    expect(canCancelReturnOrder('completed', [{ receivedQuantity: '0' }])).toBe(false);
    expect(canCancelReturnOrder('cancelled', [{ receivedQuantity: '0' }])).toBe(false);
  });

  it('enables Post inventory and Complete on ReturnDetailPage only when lines are ready', () => {
    expect(
      resolveReturnDetailActionState('receiving', [
        {
          expectedQuantity: '2',
          receivedQuantity: '2',
          lineStatus: 'inspected',
          disposition: 'restock',
          targetLocationId: 'loc-1',
        },
      ]),
    ).toEqual({ canPostInventory: true, canComplete: false });

    expect(
      resolveReturnDetailActionState('inspecting', [
        {
          expectedQuantity: '2',
          receivedQuantity: '2',
          lineStatus: 'posted',
          disposition: 'restock',
          targetLocationId: 'loc-1',
        },
      ]),
    ).toEqual({ canPostInventory: false, canComplete: true });
  });

  it('auto-advances ReturnProcessPage to the next unposted line when active line finishes posting', () => {
    const lines = [
      { id: 'l1', lineStatus: 'posted' as const, expectedQuantity: '1', receivedQuantity: '1', disposition: 'restock' as const },
      { id: 'l2', lineStatus: 'pending' as const, expectedQuantity: '2', receivedQuantity: '0', disposition: null },
    ];
    expect(resolveActiveReturnProcessLine(lines, 'l1')?.id).toBe('l2');
  });
});
