// @vitest-environment jsdom
/**
 * P-009 (client 2026-12-19): an order marked "Return pending receipt" whose customer changed their mind
 * (the parcel is still with the carrier in another city) goes back to Out for delivery without being
 * received in our warehouse first. Built from OMS-2026-11496 (Babel, Idlib).
 */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi, type OmsOrderDetail } from '../../api/oms';
import { canResumeDelivery } from '../../lib/oms-resume-delivery';
import { ToastProvider } from '../ToastProvider';
import { ResumeDeliveryModal } from './ResumeDeliveryModal';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const read = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8');

describe('P-009 a return not received yet can go back to Out for delivery', () => {
  it('only Return pending receipt offers it', () => {
    expect(canResumeDelivery('return_pending_receipt')).toBe(true);
    for (const s of ['out_for_delivery', 'returned', 'delivered', 'cancelled', 'ready_to_ship', undefined]) {
      expect(canResumeDelivery(s)).toBe(false);
    }
  });

  it('the window says nothing enters the warehouse and the waybill stays; confirming resumes the order', async () => {
    const spy = vi
      .spyOn(OmsApi, 'outForDelivery')
      .mockResolvedValue({ id: 'o-11496', status: 'out_for_delivery' } as unknown as OmsOrderDetail);
    const done = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <ResumeDeliveryModal orderId="o-11496" orderNumber="OMS-2026-11496" onClose={() => undefined} onDone={done} />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/OMS-2026-11496/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing is received into the warehouse/)).toBeInTheDocument();
    expect(screen.getByText(/same waybill/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to out for delivery' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith('o-11496'));
    await waitFor(() => expect(done).toHaveBeenCalled());
  });

  it('the order page and both row menus offer it next to Confirm return receipt', () => {
    for (const rel of [
      '../../pages/OmsOrderDetailPage.tsx',
      '../../pages/OmsOrdersListPage.tsx',
      './useOmsOrderRowActions.tsx',
    ]) {
      const src = read(rel);
      expect(src, rel).toContain('canResumeDelivery(');
      expect(src, rel).toContain('<ResumeDeliveryModal');
    }
  });
});
