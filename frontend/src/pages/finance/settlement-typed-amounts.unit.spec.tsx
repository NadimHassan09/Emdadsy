// @vitest-environment jsdom
/** D-176 (task B6): amounts typed on a SYP line, "Back to the calculated price", and the currency of a custom line. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settlementsApi = vi.hoisted(() => ({ get: vi.fn(), leftOut: vi.fn(async () => []), eligible: vi.fn(), editAmounts: vi.fn(), addCustomLine: vi.fn() }));
const auth = vi.hoisted(() => ({ role: 'super_admin' }));
vi.mock('../../api/settlements', () => ({ SettlementsApi: settlementsApi }));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role: auth.role } }) }));
vi.mock('../../components/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('../../components/finance/FinanceNav', () => ({ FinanceNav: () => null }));

import type { SettlementLine } from '../../api/settlements';
import { LineAmountsModal } from '../../components/finance/LineAmountsModal';
import { SettlementDetailPage } from './SettlementDetailPage';

const base = {
  id: 'l1', lineType: 'oms_order', sourceType: 'oms_order', sourceId: 'o1', description: 'Order OMS-1', occurredAt: null, codRecordId: 'c1', currency: 'SYP_NEW',
  codAmount: '3000.00', fulfillmentFee: '140.00', shippingFee: '350.00', codFee: '30.00', subscriptionFee: '0.00', adjustment: '0.00', carrierCost: '2.00', margin: null, net: '2480.00',
  reason: null, correctsLineId: null, shippingFeeEdited: false, amountOverrides: null, sourceChangedAt: null, sourceChange: null, removedAt: null, removeReason: null,
};
const line = (over: object = {}) => ({ ...base, ...over }) as SettlementLine;

function draft(currencies: Array<'SYP_NEW' | 'USD'>, over: object = {}) {
  const lines = currencies.map((currency) => line({ id: `l-${currency}`, currency }));
  const parts = currencies.map((currency) => ({
    currency, lines: 1, codTotal: '10', chargesTotal: '0', adjustmentsTotal: '0', net: '10', adminAmount: '-10', whoOwes: 'emdad_owes_client', payment: null,
    statement: {
      audience: 'admin', summary: { codCollected: '10', charges: '0', adjustments: '0', net: '-10', whoOwes: 'emdad_owes_client' },
      overview: { lineCount: 1, byTable: [{ key: 'oms', count: 1, net: '-10' }], net: '-10' }, cod: { rows: [], total: '10', codFeeTotal: '0' },
      fees: { fulfillment: '0', shipping: '0', codFee: '0', subscription: '0', total: '0' },
      tables: [{ key: 'oms', columns: ['codAmount', 'net'], net: '-10', rows: [{ ...base, id: `l-${currency}`, table: 'oms', recipient: 'R', products: 'P', orderStatus: 'delivered', flags: [] }] }],
      reconciles: true,
    },
  }));
  const single = { codTotal: '10', chargesTotal: '0', adjustmentsTotal: '0', net: '10', adminAmount: '-10', whoOwes: 'emdad_owes_client', statement: parts[0]?.statement ?? null };
  const none = Object.fromEntries(Object.keys(single).map((k) => [k, null]));
  return {
    id: 's1', companyId: 'c1', number: 'STL-1', status: 'draft', periodFrom: null, periodTo: null, notes: null, paymentReference: null, createdAt: '2026-12-28T00:00:00Z', issuedAt: null, settledAt: null,
    cancelledAt: null, cancelReason: null, company: { id: 'c1', name: 'Acme' }, events: [], lineCount: lines.length, rate: null, rateChoice: null, ownSypPerUsd: null, lines, parts,
    ...(currencies.includes('SYP_NEW') ? none : single), ...over,
  };
}

function mount() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/finance/settlements/s1']}>
        <Routes><Route path="/finance/settlements/:id" element={<SettlementDetailPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const modal = (l: SettlementLine, props: object = {}) => {
  const onSave = vi.fn();
  render(<LineAmountsModal line={l} isArabic={false} pending={false} showCarrierCost onClose={() => undefined} onSave={onSave} {...props} />);
  return onSave;
};
const type = (testId: string, value: string) => fireEvent.change(screen.getByTestId(testId), { target: { value } });
const save = () => fireEvent.click(screen.getByTestId('line-amounts-save'));

beforeEach(() => {
  auth.role = 'super_admin';
  settlementsApi.editAmounts.mockReset();
  settlementsApi.addCustomLine.mockReset();
});
afterEach(cleanup);

describe('D-176 the amounts window of a SYP line', () => {
  it('shows whole lira, names both currencies, and says that the order keeps its price', () => {
    modal(line());
    expect(screen.getByLabelText(/^Shipping fee \(SYP\)/)).toHaveValue('350');
    expect(screen.getByLabelText(/^COD \(SYP\)/)).toHaveValue('3000');
    expect(screen.getByLabelText(/^Carrier cost \(USD\)/)).toHaveValue('2.00');
    expect(screen.getByTestId('line-amounts-modal')).toHaveTextContent('Only on this settlement. The order keeps its own price.');
    expect(screen.queryByText('The order keeps the new fee.')).toBeNull();
    expect(screen.queryByRole('button', { name: /calculated price/ })).toBeNull();
  });

  it('300.5 is refused in words next to the field; 300 is sent; 0 is a gift', () => {
    const onSave = modal(line());
    type('line-amounts-reason', 'agreed');
    type('line-amount-shippingFee', '300.5');
    save();
    expect(screen.getByTestId('line-amount-shippingFee-error')).toHaveTextContent('Enter a whole number of SYP, like 300.');
    expect(onSave).not.toHaveBeenCalled();
    type('line-amount-shippingFee', '300');
    type('line-amount-fulfillmentFee', '0');
    save();
    expect(onSave).toHaveBeenCalledWith({ reason: 'agreed', shippingFee: '300', fulfillmentFee: '0' });
  });

  it('the carrier cost still takes cents, and only a super admin has the field', () => {
    const onSave = modal(line());
    type('line-amounts-reason', 'invoice');
    type('line-amount-carrierCost', '1.75');
    save();
    expect(onSave).toHaveBeenCalledWith({ reason: 'invoice', carrierCost: '1.75' });
    cleanup();
    modal(line(), { showCarrierCost: false });
    expect(screen.queryByTestId('line-amount-carrierCost')).toBeNull();
  });

  it('"Back to the calculated price" is on typed amounts only and sends their names; typing again takes it back', () => {
    const typed = line({ shippingFee: '300.00', shippingFeeEdited: true, amountOverrides: { codFee: '5.00' }, codFee: '5.00' });
    const onSave = modal(typed);
    expect(screen.getAllByRole('button', { name: /^Back to the calculated price/ })).toHaveLength(2);
    fireEvent.click(screen.getByTestId('line-amount-shippingFee-calculated'));
    fireEvent.click(screen.getByTestId('line-amount-codFee-calculated'));
    expect(screen.getByTestId('line-amount-shippingFee')).toHaveValue('');
    expect(screen.getByTestId('line-amount-shippingFee')).toHaveAttribute('placeholder', 'Calculated when you save');
    type('line-amount-codFee', '7');
    save();
    expect(onSave).not.toHaveBeenCalled();
    type('line-amounts-reason', 'agreed');
    save();
    expect(onSave).toHaveBeenCalledWith({ reason: 'agreed', codFee: '7', calculated: ['shippingFee'] });
  });

  it('a dollar line is as before: decimals, its own hint and no way back', () => {
    const onSave = modal(line({ currency: 'USD', shippingFee: '3.00', shippingFeeEdited: true }));
    expect(screen.getByText('The order keeps the new fee.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Shipping fee/)).toHaveValue('3.00');
    expect(screen.queryByRole('button', { name: /calculated price/ })).toBeNull();
    type('line-amount-shippingFee', '3.75');
    type('line-amounts-reason', 'agreed');
    save();
    expect(onSave).toHaveBeenCalledWith({ reason: 'agreed', shippingFee: '3.75' });
  });

  it('Arabic', () => {
    modal(line({ shippingFeeEdited: true }), { isArabic: true });
    expect(screen.getByLabelText(/^رسوم الشحن \(ل\.س\)/)).toHaveValue('350');
    expect(screen.getByRole('button', { name: /العودة إلى السعر المحسوب/ })).toBeInTheDocument();
  });
});

describe('D-176 the settlement page', () => {
  it.each([['super_admin', true], ['wh_manager', false]])('%s opens "Edit amounts" on a SYP line; carrier cost field: %s', async (role, shown) => {
    auth.role = role;
    settlementsApi.get.mockResolvedValue(draft(['SYP_NEW']));
    settlementsApi.editAmounts.mockResolvedValue(draft(['SYP_NEW']));
    mount();
    fireEvent.click(await screen.findByTestId('settlement-line-edit-amounts'));
    expect(!!screen.queryByTestId('line-amount-carrierCost')).toBe(shown);
    type('line-amount-shippingFee', '300');
    type('line-amounts-reason', 'agreed');
    save();
    await waitFor(() => expect(settlementsApi.editAmounts).toHaveBeenCalledWith('s1', 'l-SYP_NEW', { reason: 'agreed', shippingFee: '300' }));
  });

  it('both currencies: a custom line asks SYP or dollars, and whole lira for SYP', async () => {
    settlementsApi.get.mockResolvedValue(draft(['SYP_NEW', 'USD']));
    settlementsApi.addCustomLine.mockResolvedValue(draft(['SYP_NEW', 'USD']));
    mount();
    type((await screen.findByTestId('settlement-custom-description')).getAttribute('data-testid')!, 'Boxes');
    type('settlement-custom-amount', '12.50');
    type('settlement-custom-reason', 'agreed');
    const add = screen.getByTestId('settlement-custom-add');
    expect(add).toHaveAttribute('title', 'Choose SYP or dollars.');
    const currency = screen.getByLabelText('Currency');
    expect(within(currency).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose', 'SYP', 'USD']);
    fireEvent.change(currency, { target: { value: 'SYP' } });
    expect(add).toBeDisabled();
    expect(add).toHaveAttribute('title', 'Enter a whole number of SYP, like 500 or -500.');
    fireEvent.change(currency, { target: { value: 'USD' } });
    expect(add).toBeEnabled();
    fireEvent.change(currency, { target: { value: 'SYP' } });
    type('settlement-custom-amount', '-500');
    fireEvent.click(add);
    await waitFor(() => expect(settlementsApi.addCustomLine).toHaveBeenCalledWith('s1', { description: 'Boxes', amount: '-500', reason: 'agreed', currency: 'SYP' }));
  });

  it.each([['SYP_NEW', 'Amount (SYP)', '-500', 'SYP'], ['USD', 'Amount', '-5.50', undefined]] as const)('%s alone: nobody is asked for the currency', async (only, label, amount, currency) => {
    settlementsApi.get.mockResolvedValue(draft([only]));
    settlementsApi.addCustomLine.mockResolvedValue(draft([only]));
    mount();
    fireEvent.change(await screen.findByLabelText(label), { target: { value: amount } });
    type('settlement-custom-description', 'Boxes');
    type('settlement-custom-reason', 'agreed');
    expect(screen.queryByTestId('settlement-custom-currency')).toBeNull();
    fireEvent.click(screen.getByTestId('settlement-custom-add'));
    await waitFor(() => expect(settlementsApi.addCustomLine).toHaveBeenCalledWith('s1', { description: 'Boxes', amount, reason: 'agreed', ...(currency ? { currency } : {}) }));
  });

  it('cancelling says that typed amounts are lost, only when there are some', async () => {
    const typed = draft(['SYP_NEW']);
    settlementsApi.get.mockResolvedValue({ ...typed, lines: [{ ...typed.lines[0], shippingFeeEdited: true }] });
    mount();
    const lost = 'The fees typed by hand on this settlement are lost.';
    expect(await screen.findByText(lost)).toBeInTheDocument();
    cleanup();
    settlementsApi.get.mockResolvedValue(typed);
    mount();
    await screen.findByTestId('settlement-cancel-reason');
    expect(screen.queryByText(lost)).toBeNull();
  });
});
