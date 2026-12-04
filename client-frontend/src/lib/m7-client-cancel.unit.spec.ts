/** Milestone 7 (FIN-0187, FIN-0192; D-015, D-097): client cancel with an optional reason and "Are you sure?". */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('../services/apiClient', () => ({ apiClient: { post: (...a: unknown[]) => post(...a), get: vi.fn() } }));

import { cancelClientOmsOrder, cancelClientOmsOrdersBulk, revertCancelClientOmsOrder } from '../services/clientOmsOrdersService';

const SRC = resolve(__dirname, '..');

beforeEach(() => {
  post.mockReset();
  post.mockResolvedValue({ data: {} });
});

describe('Milestone 7 client cancel', () => {
  it('FIN-0187 a client reason is optional: sent trimmed when given, left out when empty', async () => {
    await cancelClientOmsOrder('o-1', '  changed my mind ');
    expect(post).toHaveBeenLastCalledWith('/oms/orders/o-1/cancel', { reason: 'changed my mind' });
    await cancelClientOmsOrder('o-1', '   ');
    expect(post).toHaveBeenLastCalledWith('/oms/orders/o-1/cancel', {});
    await cancelClientOmsOrder('o-1');
    expect(post).toHaveBeenLastCalledWith('/oms/orders/o-1/cancel', {});
    await cancelClientOmsOrdersBulk(['a', 'b']);
    expect(post).toHaveBeenLastCalledWith('/oms/orders/cancel-bulk', { ids: ['a', 'b'] });
    await cancelClientOmsOrdersBulk(['a'], 'duplicate');
    expect(post).toHaveBeenLastCalledWith('/oms/orders/cancel-bulk', { ids: ['a'], reason: 'duplicate' });
  });

  it('FIN-0192 the client undo sends no reason (it is optional for a client)', async () => {
    await revertCancelClientOmsOrder('o-2');
    expect(post).toHaveBeenLastCalledWith('/oms/orders/o-2/cancel-revert', {});
  });

  it('FIN-0187 the order page and the bulk cancel ask "Are you sure?" before cancelling', () => {
    const detail = readFileSync(join(SRC, 'pages/EcommerceOrderDetailPage.tsx'), 'utf8');
    expect(detail).toMatch(/Are you sure you want to cancel this order\?/);
    expect(detail).toMatch(/Reason \(optional\)/);
    expect(detail).toMatch(/onClick=\{\(\) => setCancelAsk\(true\)\}/);
    const list = readFileSync(join(SRC, 'pages/EcommerceOrdersPage.tsx'), 'utf8');
    expect(list).toMatch(/Are you sure you want to cancel the selected orders\?/);
  });

  it('FIN-0192 confirming an order (single or bulk) asks "Are you sure?" first', () => {
    const detail = readFileSync(join(SRC, 'pages/EcommerceOrderDetailPage.tsx'), 'utf8');
    expect(detail).toMatch(/Are you sure you want to confirm this order\?/);
    const list = readFileSync(join(SRC, 'pages/EcommerceOrdersPage.tsx'), 'utf8');
    expect(list).toMatch(/Are you sure you want to confirm the selected orders\?/);
  });

  it('FIN-0187 a bulk client cancel covers every stage before admin approval (D-097)', () => {
    const list = readFileSync(join(SRC, 'pages/EcommerceOrdersPage.tsx'), 'utf8');
    for (const s of ['waiting_for_confirmation', 'confirmed_waiting_for_admin_approval', 'pending_approval']) {
      expect(list).toContain(`row.status === '${s}'`);
    }
  });
});
