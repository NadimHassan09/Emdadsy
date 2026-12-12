/** Owner 2026-12-12: the handover preview must not promise "Out for delivery" when Apply would fail. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/oms', () => ({ OmsApi: { list: vi.fn() } }));
import { OmsApi } from '../api/oms';
import { orderReviewLookup } from './oms-status-scan-review';

const order = (status: string, outbound: string | null) => ({
  id: 'o1', orderNumber: 'OMS-1', status, linkedOutboundOrder: outbound ? { status: outbound } : null,
});

describe('handover by scan: preview', () => {
  beforeEach(() => vi.mocked(OmsApi.list).mockReset());

  it('rejects an order whose shipping is not confirmed yet, saying what to do', async () => {
    vi.mocked(OmsApi.list).mockResolvedValue({ items: [order('ready_to_ship', 'waiting_for_shipping_details')] } as never);
    const res = await orderReviewLookup('OMS-1', 'handover', false);
    expect(res.ok).toBe(false);
    expect(res.ok ? '' : res.message).toContain('Confirm shipping first');
  });

  it('accepts an order whose shipping is confirmed', async () => {
    vi.mocked(OmsApi.list).mockResolvedValue({ items: [order('ready_to_ship', 'ready_to_ship')] } as never);
    const res = await orderReviewLookup('OMS-1', 'handover', false);
    expect(res.ok).toBe(true);
  });

  it('an order already out for delivery is "no change", not an error', async () => {
    vi.mocked(OmsApi.list).mockResolvedValue({ items: [order('out_for_delivery', 'out_for_delivery')] } as never);
    const res = await orderReviewLookup('OMS-1', 'handover', false);
    expect(res.ok && res.entry.noChange).toBe(true);
  });
});
