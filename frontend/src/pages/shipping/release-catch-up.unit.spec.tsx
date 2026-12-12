// @vitest-environment jsdom
/** Post-release carrier catch-up page (2026-12-12). */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CatchUpRow } from '../../api/shipping';
import { canAccessPath } from '../../lib/rbac';

const report = vi.fn();
const apply = vi.fn();
vi.mock('../../api/shipping', () => ({
  ReleaseCatchUpApi: { report: (...a: unknown[]) => report(...a), apply: (...a: unknown[]) => apply(...a) },
}));
let role = 'super_admin';
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { role } }) }));
const toastSuccess = vi.fn();
vi.mock('../../components/ToastProvider', () => ({ useToast: () => ({ success: toastSuccess, error: vi.fn() }) }));

import { ReleaseCatchUpPage } from './ReleaseCatchUpPage';

afterEach(cleanup);
beforeEach(() => {
  report.mockReset();
  apply.mockReset();
  role = 'super_admin';
});

const row = (patch: Partial<CatchUpRow>): CatchUpRow => ({
  orderId: 'o1',
  orderNumber: 'OMS-2026-00001',
  companyId: 'c1',
  carrierCode: 'FATIH_CARGO',
  carrierName: 'Fatih Cargo',
  awb: 'AWB-1',
  orderStatus: 'out_for_delivery',
  carrierStatus: 'delivered',
  carrierLabelAr: 'تم التسليم بنجاح',
  carrierLabelEn: 'Delivered successfully',
  carrierRawStatus: 'delivered',
  carrierText: null,
  eventAt: '2026-12-12T10:00:00.000Z',
  polledAt: '2026-12-12T10:05:00.000Z',
  eventId: 'e1',
  canApply: true,
  blockedReason: null,
  blockedMessage: null,
  ...patch,
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ReleaseCatchUpPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const rows = [
  row({}),
  row({ orderId: 'o2', orderNumber: 'OMS-2026-00002', orderStatus: 'returned', canApply: false, blockedReason: 'order_returned' }),
];

describe('carrier catch-up page', () => {
  it('is for super_admin and wh_manager only, like the backend guard', () => {
    expect(canAccessPath('super_admin', '/shipping/catch-up')).toBe(true);
    expect(canAccessPath('wh_manager', '/shipping/catch-up')).toBe(true);
    for (const r of ['wh_operator', 'finance', 'viewer']) expect(canAccessPath(r, '/shipping/catch-up')).toBe(false);
  });

  it('reads nothing until the window start is given, then lists orders with the blocked reason', async () => {
    report.mockResolvedValue({ since: 'x', generatedAt: new Date().toISOString(), rows });
    renderPage();
    expect(report).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Release window started at/), { target: { value: '2026-12-12T09:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check carriers' }));
    await screen.findByText('OMS-2026-00001');
    expect(report).toHaveBeenCalledWith(new Date('2026-12-12T09:30').toISOString());
    expect(screen.getByText(/returned or waiting for its return/)).toBeInTheDocument();
    expect(screen.getByText('1 to apply, 1 need a decision.', { exact: false })).toBeInTheDocument();
  });

  it('a super admin applies one order after confirming; the result is listed', async () => {
    report.mockResolvedValue({ since: 'x', generatedAt: new Date().toISOString(), rows });
    apply.mockResolvedValue({ results: [{ orderId: 'o1', orderNumber: 'OMS-2026-00001', outcome: 'applied', message: 'ok' }] });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Check carriers' }));
    await screen.findByText('OMS-2026-00001');
    // Only the applicable row has a checkbox (plus the select-all box).
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith({ since: expect.any(String), orderIds: ['o1'] }));
    await screen.findByText('Last apply');
    expect(toastSuccess).toHaveBeenCalled();
  });

  it('a warehouse manager reads the report but has no apply control', async () => {
    role = 'wh_manager';
    report.mockResolvedValue({ since: 'x', generatedAt: new Date().toISOString(), rows });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Check carriers' }));
    await screen.findByText('OMS-2026-00001');
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply selected' })).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });
});
