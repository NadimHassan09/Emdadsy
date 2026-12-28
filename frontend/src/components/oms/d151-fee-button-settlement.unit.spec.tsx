/** @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi } from '../../api/oms';
import { ToastProvider } from '../ToastProvider';
import { OmsEditShippingFeeModal } from './OmsEditShippingFeeModal';

vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: 'super_admin' } }) }));

const order = (id: string) => ({ id, orderNumber: `OMS-${id}`, shippingFee: '5.00', currency: 'USD' });
const settled = (nextSettlementAmount: string) => ({ state: 'settled', settlementNumber: 'SET-1', nextSettlementAmount, draftNumber: null });
const saved = (id: string, editMoney?: object) => ({
  id, orderNumber: `OMS-${id}`, previousShippingFee: '5', newShippingFee: '6.5', difference: '1.5', subtotal: '10', status: 'delivered', editMoney,
});

function open(ids: string[], isArabic = false) {
  const client = new QueryClient();
  // A new array each time, as the page gives after its list was loaded again.
  const page = () => (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <OmsEditShippingFeeModal open onClose={vi.fn()} orders={ids.map(order)} isArabic={isArabic} />
      </ToastProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(page());
  return { listLoadedAgain: () => rerender(page()) };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('(D-151) the fee window says what goes to the next settlement', () => {
  it.each([
    [false, /reason \(required\)/i, 'Save Fee', "-1.50 USD goes to the client's next settlement."],
    [true, /سبب التعديل/, 'حفظ التعديل', 'سيُضاف \u2066-1.50 USD\u2069 إلى التسوية القادمة للعميل.'],
  ])('one paid order (Arabic: %s)', async (isArabic, reason, button, text) => {
    vi.spyOn(OmsApi, 'adjustShippingFee').mockResolvedValue(saved('1', settled('-1.50')) as never);
    open(['1'], isArabic);
    fireEvent.change(screen.getByLabelText(reason), { target: { value: 'Weight correction' } });
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(await screen.findByText(text, { exact: false })).toBeInTheDocument();
  });

  it('an order that was not paid says nothing about a settlement', async () => {
    vi.spyOn(OmsApi, 'adjustShippingFee').mockResolvedValue(saved('1', { ...settled('0'), state: 'issued', nextSettlementAmount: null }) as never);
    open(['1']);
    fireEvent.change(screen.getByLabelText(/reason \(required\)/i), { target: { value: 'Weight correction' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Fee' }));
    expect(await screen.findByText('Shipping fee updated for order OMS-1.')).toBeInTheDocument();
    expect(screen.queryByText(/next settlement/)).toBeNull();
  });

  it('many orders: the note stands beside the paid order only', async () => {
    vi.spyOn(OmsApi, 'adjustShippingFeeBulk').mockResolvedValue({
      requested: 2, updated: 2, failed: 0, failures: [], updatedOrders: [saved('1', settled('-1.50')), saved('2')],
    } as never);
    const { listLoadedAgain } = open(['1', '2']);
    fireEvent.change(screen.getByLabelText(/common reason/i), { target: { value: 'New price' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review & Confirm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Adjustments (2)' }));
    const note = await screen.findByText("-1.50 USD goes to the client's next settlement.");
    expect(note.closest('tr')).toHaveTextContent('OMS-1');
    expect(screen.getAllByText(/next settlement/)).toHaveLength(1);
    listLoadedAgain();
    expect(screen.getByText(/2 of 2 orders updated/)).toBeInTheDocument(); // the result stays until it is closed
  });
});
