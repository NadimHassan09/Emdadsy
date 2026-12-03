// @vitest-environment jsdom
/** Milestone 14: "Delete permanently" on cancelled orders (FIN-0189, FIN-0191). */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi, type OmsOrderDeleteCheck } from '../../api/oms';
import { showPermanentDelete } from '../../lib/oms-order-delete';
import { DeleteOrderPermanentlyModal } from './DeleteOrderPermanentlyModal';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const order = { id: 'o-1', orderNumber: 'OMS-0001' };

function renderModal(check: OmsOrderDeleteCheck, onDeleted = vi.fn()) {
  vi.spyOn(OmsApi, 'deleteCheck').mockResolvedValue(check);
  const del = vi
    .spyOn(OmsApi, 'delete')
    .mockResolvedValue({ ok: true, orderNumber: order.orderNumber, archiveId: 'a-1', outboundDeleted: true });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <DeleteOrderPermanentlyModal open order={order} onClose={() => undefined} onDeleted={onDeleted} />
    </QueryClientProvider>,
  );
  return { del, onDeleted };
}

const ok: OmsOrderDeleteCheck = {
  orderId: 'o-1',
  orderNumber: 'OMS-0001',
  status: 'cancelled',
  allowedRole: true,
  deletable: true,
  blockers: [],
};

describe('Milestone 14 admin permanent deletion', () => {
  it('FIN-0191 "Delete permanently" shows only on a cancelled order and only to super_admin and wh_manager', () => {
    expect(showPermanentDelete('cancelled', 'super_admin')).toBe(true);
    expect(showPermanentDelete('cancelled', 'wh_manager')).toBe(true);
    for (const role of ['finance', 'wh_operator', 'inventory_controller', 'viewer', undefined]) {
      expect(showPermanentDelete('cancelled', role)).toBe(false);
    }
    for (const status of ['waiting_for_confirmation', 'processing', 'delivered', 'returned']) {
      expect(showPermanentDelete(status, 'super_admin')).toBe(false);
    }
  });

  it('FIN-0189 a blocked order names the blocking condition and offers no delete', async () => {
    renderModal({
      ...ok,
      deletable: false,
      blockers: [{ code: 'has_return', message: 'The order has a return, so it must stay for the return history.' }],
    });
    expect(await screen.findByTestId('delete-permanently-blockers')).toHaveTextContent('The order has a return');
    expect(screen.queryByTestId('delete-permanently-reason')).toBeNull();
    expect(screen.getByTestId('delete-permanently-continue')).toBeDisabled();
  });

  it('FIN-0191 a reason is required, then "Are you sure?", then the delete sends the reason', async () => {
    const { del, onDeleted } = renderModal(ok);
    const reason = await screen.findByTestId('delete-permanently-reason');
    const next = screen.getByTestId('delete-permanently-continue');
    expect(next).toBeDisabled();
    fireEvent.change(reason, { target: { value: 'ab' } });
    expect(next).toBeDisabled();
    fireEvent.change(reason, { target: { value: '  entered twice  ' } });
    expect(next).toBeEnabled();
    fireEvent.click(next);
    expect(screen.getByText(/Are you sure\? OMS-0001 will be deleted permanently/)).toBeInTheDocument();
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('delete-permanently-confirm'));
    await waitFor(() => expect(del).toHaveBeenCalledWith('o-1', 'entered twice'));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith('OMS-0001'));
  });

  it('FIN-0191 the order page, the list and the batch rows all use the permanent delete dialog', () => {
    for (const file of [
      '../../pages/OmsOrderDetailPage.tsx',
      '../../pages/OmsOrdersListPage.tsx',
      './useOmsOrderRowActions.tsx',
    ]) {
      const src = readFileSync(resolve(__dirname, file), 'utf8');
      expect(src, file).toMatch(/<DeleteOrderPermanentlyModal/);
      expect(src, file).toMatch(/showPermanentDelete\(/);
      expect(src, file).not.toMatch(/OmsApi\.delete\(/);
    }
  });
});
