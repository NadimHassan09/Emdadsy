// @vitest-environment jsdom
/** D-165 (task A7): the COD page with lira and dollars. Two currencies are never one number. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CodApi } from '../api/oms';
import { MoneyApi } from '../api/money';
import { CodAmountModal } from '../components/oms/CodAmountEditor';
import { ToastProvider } from '../components/ToastProvider';
import { OmsCodPage } from './OmsCodReturnsPages';

vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: 'super_admin', tenantCompanyId: null } }) }));
vi.mock('../api/companies', () => ({ CompaniesApi: { list: async () => [{ id: 'co-1', name: 'Trader One' }] } }));
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const row = (id: string, amount: string, currency: string) => ({
  id, companyId: 'co-1', omsOrderId: `o-${id}`, company: { id: 'co-1', name: 'Trader One' }, omsOrder: { orderNumber: `OMS-${id}`, recipientName: 'Sami' },
  originalAmount: amount, currentAmount: amount, currency, status: 'available', createdAt: '2026-12-28T00:00:00Z', adjustments: [],
});
const LIRA = { status: 'available', currency: 'SYP_NEW', count: 1, amount: '3000' };
const DOLLAR = { status: 'available', currency: 'USD', count: 1, amount: '45.50' };
const counts = (byCurrency: object[]) => ({
  all: byCurrency.length, pending: 0, available: byCurrency.length, paid_out: 0, settled: 0, returned: 0, invalidated: 0, byCurrency,
  amounts: byCurrency.includes(DOLLAR) ? { available: '45.50', allValid: '45.50' } : { allValid: '0.00' },
});
const wrap = (node: React.ReactNode) =>
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider>{node}</ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
function open(byCurrency: object[], current: 'USD' | 'SYP_NEW' = 'SYP_NEW') {
  vi.spyOn(MoneyApi, 'orderCurrency').mockResolvedValue({ currency: current } as never);
  vi.spyOn(CodApi, 'statusCounts').mockResolvedValue(counts(byCurrency) as never);
  const list = vi.spyOn(CodApi, 'list').mockResolvedValue({ items: [row('L', '3000', 'SYP_NEW'), row('D', '45.5', 'USD')], total: 2, limit: 50, offset: 0 } as never);
  wrap(<OmsCodPage />);
  return list;
}
const card = async (name: RegExp) => within(screen.getByRole('group', { name: 'COD status' })).findByRole('button', { name });

beforeEach(() => { window.sessionStorage.clear(); window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('(A7) the COD page', () => {
  it('shows a total per currency on the cards, the line under them and the rows', async () => {
    open([DOLLAR, LIRA]);
    expect(await screen.findAllByText('3,000 SYP')).not.toHaveLength(0);
    for (const name of [/Available/, /All statuses/]) {
      expect(await card(name)).toHaveTextContent('$45.50');
      expect(await card(name)).toHaveTextContent('3,000 SYP');
    }
    expect(screen.getByTestId('cod-amounts-line')).toHaveTextContent('$45.50 and 3,000 SYP');
    expect(document.body.textContent).not.toMatch(/3,?045|SYP_NEW/);
  });

  it('with dollars only, the cards are as before', async () => {
    open([DOLLAR], 'USD');
    await waitFor(async () => expect(await card(/Available/)).toHaveTextContent('$45.50'));
    expect((await card(/Available/)).textContent).not.toMatch(/SYP/);
  });

  it('the amount filter names its currency: it starts on the one of new orders, and goes with the amounts', async () => {
    const list = open([DOLLAR, LIRA]);
    fireEvent.click(await screen.findByRole('button', { name: /More filters/ }));
    const currency = (await screen.findByLabelText('Currency of the amount')) as HTMLSelectElement;
    await waitFor(() => expect(currency).toHaveValue('SYP'));
    expect(list.mock.calls.every(([p]) => !(p as { amountCurrency?: string }).amountCurrency)).toBe(true); // no amount, no currency
    fireEvent.change(screen.getByLabelText('Amount from'), { target: { value: '1000' } });
    await waitFor(() => expect(list).toHaveBeenCalledWith(expect.objectContaining({ amountMin: 1000, amountCurrency: 'SYP' })));
    expect(await screen.findByText(/1,000 SYP/)).toBeInTheDocument();
    fireEvent.change(currency, { target: { value: 'USD' } });
    await waitFor(() => expect(list).toHaveBeenCalledWith(expect.objectContaining({ amountMin: 1000, amountCurrency: 'USD' })));
  });
});

describe('(A7) changing a lira COD', () => {
  const lines = [{ productId: 'p1', label: 'Cup', quantity: 2, unitPrice: 1500 }];
  const change = (amount: string) => {
    fireEvent.change(screen.getByTestId('cod-edit-amount'), { target: { value: amount } });
    fireEvent.change(screen.getByTestId('cod-edit-reason'), { target: { value: 'One broken' } });
  };
  it('refuses 2,500.50, accepts 2,500 and 0, and writes SYP', async () => {
    const set = vi.spyOn(CodApi, 'setAmount').mockResolvedValue({} as never);
    wrap(<CodAmountModal open onClose={vi.fn()} orderId="o1" codRecordId="c1" current={3000} currency="SYP_NEW" lines={lines} />);
    change('2500.5');
    expect(screen.getByTestId('cod-edit-problem')).toHaveTextContent('Amounts in lira are whole numbers.');
    expect(screen.getByTestId('cod-edit-save')).toBeDisabled();
    change('0');
    expect(screen.getByTestId('cod-edit-save')).toBeEnabled();
    change('2500');
    expect(screen.getByTestId('cod-edit-preview')).toHaveTextContent('Current COD: 3,000 SYP → new COD: 2,500 SYP');
    expect(document.body.textContent).not.toMatch(/SYP_NEW/);
    fireEvent.click(screen.getByTestId('cod-edit-save'));
    await waitFor(() => expect(set).toHaveBeenCalledWith('c1', { amount: 2500, reason: 'One broken' }));
  });
  it('a dollar COD keeps its cents', () => {
    wrap(<CodAmountModal open onClose={vi.fn()} orderId="o1" codRecordId="c1" current={45.5} currency="USD" lines={lines} />);
    change('40.25');
    expect(screen.getByTestId('cod-edit-preview')).toHaveTextContent('Current COD: $45.50 → new COD: $40.25');
    expect(screen.getByTestId('cod-edit-save')).toBeEnabled();
  });
});
