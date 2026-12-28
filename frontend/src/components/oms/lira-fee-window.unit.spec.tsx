// @vitest-environment jsdom
/** D-164 (task A6): the fee window with lira orders. The price is in dollars, and only a super admin sees it. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OmsApi } from '../../api/oms';
import { ToastProvider } from '../ToastProvider';
import { OmsEditShippingFeeModal } from './OmsEditShippingFeeModal';

const auth = vi.hoisted(() => ({ role: 'super_admin' }));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: auth.role, tenantCompanyId: null } }) }));

const LIRA = { id: 'l1', orderNumber: 'OMS-LIRA', shippingFee: '2.5', currency: 'SYP_NEW' };
const DOLLAR = { id: 'd1', orderNumber: 'OMS-DOLLAR', shippingFee: '3.25', currency: 'USD' };
const ONLY = 'Only a super admin can change this price.';

function open(orders: Array<typeof LIRA>, isArabic = false) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider><OmsEditShippingFeeModal open onClose={vi.fn()} orders={orders} isArabic={isArabic} /></ToastProvider>
    </QueryClientProvider>,
  );
}
const row = (text: string) => screen.getByText(text).closest('tr') as HTMLElement;
const saved = (id: string) => ({ id, orderNumber: id, previousShippingFee: '3.25', newShippingFee: '6', difference: '2.75', subtotal: '10', status: 'processing' });
beforeEach(() => { auth.role = 'super_admin'; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('(A6) the fee window with a lira order', () => {
  it('super admin, one lira order: every amount is in dollars, and no database code', () => {
    open([LIRA]);
    fireEvent.change(screen.getByLabelText(/^New Fee \(USD\)/), { target: { value: '4' } });
    expect(document.body).toHaveTextContent('2.50 USD');
    expect(document.body).toHaveTextContent('+1.50 USD');
    expect(document.body.textContent).not.toMatch(/SYP/);
  });

  it('warehouse manager, a lira and a dollar order: a field for the dollar order only, and only that one is sent', async () => {
    auth.role = 'wh_manager';
    const send = vi.spyOn(OmsApi, 'adjustShippingFeeBulk').mockResolvedValue({ requested: 1, updated: 1, failed: 0, failures: [], updatedOrders: [saved('d1')] } as never);
    open([LIRA, DOLLAR]);
    expect(row('OMS-LIRA')).toHaveTextContent(ONLY);
    expect(within(row('OMS-LIRA')).queryByRole('spinbutton')).toBeNull();
    expect(row('OMS-LIRA').textContent).not.toMatch(/2\.5/);
    fireEvent.change(within(row('OMS-DOLLAR')).getByRole('spinbutton'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText(/common reason/i), { target: { value: 'New price' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review & Confirm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Adjustments (1)' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ items: [{ id: 'd1', shippingFee: 6, reason: 'New price' }], reason: 'New price' }));
  });

  it.each([[false, ONLY, 'Save Fee'], [true, 'يستطيع مدير النظام فقط تغيير هذا السعر.', 'حفظ التعديل']])(
    'warehouse manager, one lira order (Arabic: %s): the reason, no amount, nothing to save', (isArabic, text, save) => {
      auth.role = 'wh_manager';
      open([LIRA], isArabic);
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.queryByRole('spinbutton')).toBeNull();
      expect(screen.queryByRole('button', { name: save })).toBeNull();
      expect(document.body.textContent).not.toMatch(/2\.5/);
    },
  );

  it('warehouse manager, only lira orders: nothing to confirm', () => {
    auth.role = 'wh_manager';
    open([LIRA, { ...LIRA, id: 'l2', orderNumber: 'OMS-LIRA-2' }]);
    expect(screen.getAllByText(ONLY)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Review & Confirm' })).toBeNull();
  });
});
