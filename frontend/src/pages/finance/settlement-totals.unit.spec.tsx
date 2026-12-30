// @vitest-environment jsdom
/** D-179 (task B9): the finance totals show one amount per currency, and dollars alone look as before. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearListUiCache } from '../../../../shared/design-system-next/hooks/listUiCache';

const settlementsApi = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), dashboard: vi.fn() }));
vi.mock('../../api/settlements', () => ({ SettlementsApi: settlementsApi }));
vi.mock('../../api/companies', () => ({ CompaniesApi: { list: vi.fn(async () => [{ id: 'c1', name: 'Acme' }]) } }));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'super_admin' } }) }));
vi.mock('../../components/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));

import { FinanceDashboardPage } from './FinanceDashboardPage';
import { SettlementsPage } from './SettlementsPage';

function mount(page: JSX.Element) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={['/finance/settlements']}>{page}</MemoryRouter></QueryClientProvider>);
}

type Amount = [currency: string, amount: string, count?: number];
const figure = (count: number, ...amounts: Amount[]) => ({ count, byCurrency: amounts.map(([currency, amount, n = count]) => ({ currency, amount, count: n })) });
const none = figure(0, ['USD', '0.00']);
const dashboard = (over = {}) => ({
  emdadOwesClients: none, clientsOweEmdad: none, availableUnsettledCod: none, codOnOpenSettlements: none, pendingCod: none,
  unsettledSubscriptions: { byCurrency: [{ currency: 'USD', amount: '0.00' }] }, openAdjustments: { byCurrency: [{ currency: 'USD', amount: '0.00' }] },
  carriedForward: null, drafts: 0, issued: 1, open: [], ...over,
});
const money = (currency: string, codTotal: string, adminAmount: string, paid = false) => ({ currency, codTotal, chargesTotal: '0', adjustmentsTotal: '0', adminAmount, paid });
const card = (key: string) => screen.findByTestId(`dashboard-amount-${key}`);

const part = (currency: 'USD' | 'SYP_NEW', cod: string, reference?: string) => ({
  currency, lines: 1, codTotal: cod, chargesTotal: '0', adjustmentsTotal: '0', net: cod, adminAmount: `-${cod}`, whoOwes: 'emdad_owes_client',
  payment: reference ? { reference, paidAt: '2026-12-29T00:00:00Z' } : null,
});
const settlement = {
  id: 's1', companyId: 'c1', number: 'STL-2026-00001', status: 'issued', periodFrom: null, periodTo: null, notes: null, paymentReference: null,
  createdAt: '2026-12-28T00:00:00Z', company: { id: 'c1', name: 'Acme' }, lineCount: 2,
  codTotal: null, chargesTotal: null, adjustmentsTotal: null, net: null, adminAmount: null, whoOwes: null,
};
const page = (over = {}) => ({ items: [], total: 0, page: 1, limit: 25, totals: null, ...over });

beforeEach(() => {
  for (const k of ['draft', 'applied']) clearListUiCache(`filters:/finance/settlements:${k}`);
  settlementsApi.list.mockReset().mockResolvedValue(page());
  settlementsApi.dashboard.mockReset().mockResolvedValue(dashboard());
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('finance dashboard', () => {
  it('1: both currencies in one card, SYP first, one settlement', async () => {
    settlementsApi.dashboard.mockResolvedValue(dashboard({ emdadOwesClients: figure(1, ['SYP_NEW', '2480'], ['USD', '85.00']) }));
    mount(<FinanceDashboardPage />);
    const amount = await card('emdad-owes');
    expect([...amount.children].map((x) => x.textContent)).toEqual(['2,480 SYP', '$85.00']);
    expect(screen.getByTestId('dashboard-card-emdad-owes')).toHaveTextContent('1 · Issued settlements');
  });

  it('3: dollars alone look as before', async () => {
    settlementsApi.dashboard.mockResolvedValue(dashboard({ pendingCod: figure(2, ['USD', '45.50']) }));
    mount(<FinanceDashboardPage />);
    expect(await card('pending')).toHaveTextContent(/^\$45\.50$/);
    expect(await card('emdad-owes')).toHaveTextContent(/^\$0\.00$/);
  });

  it('4: an amount with the old code SYP says that it was saved before the change', async () => {
    settlementsApi.dashboard.mockResolvedValue(dashboard({ availableUnsettledCod: figure(2, ['SYP_NEW', '3000', 1], ['SYP', '7000.00', 1]) }));
    mount(<FinanceDashboardPage />);
    const amount = await card('available');
    expect([...amount.children].map((x) => x.textContent)).toEqual(['3,000 SYP', '7,000 SYP (saved before the change)']);
    expect(amount.querySelector('small')).toHaveTextContent('(saved before the change)');
  });

  it('the open settlements have a line per currency, and a paid one says so', async () => {
    const row = { id: 's1', number: 'STL-1', status: 'issued', company: { id: 'c1', name: 'Acme' } };
    settlementsApi.dashboard.mockResolvedValue(dashboard({
      open: [{ ...row, parts: [money('SYP_NEW', '3000', '-2480', true), money('USD', '90.00', '-85.00')] }, { ...row, id: 's2', number: 'STL-2', parts: [money('USD', '10.00', '-5.00')] }],
    }));
    mount(<FinanceDashboardPage />);
    const both = (await screen.findByText('STL-1')).closest('tr')!;
    expect(both).toHaveTextContent('3,000 SYP');
    expect(both).toHaveTextContent('$90.00');
    expect(both).toHaveTextContent('-2,480 SYP · Paid');
    expect(both).toHaveTextContent('-$85.00');
    const dollars = screen.getByText('STL-2').closest('tr')!;
    expect(within(dollars).getByText('10.00')).toBeInTheDocument();
    expect(within(dollars).getByText('-5.00')).toBeInTheDocument();
  });

  it('in Arabic', async () => {
    window.localStorage.setItem('wms-ui-language', 'AR');
    settlementsApi.dashboard.mockResolvedValue(dashboard({ availableUnsettledCod: figure(2, ['SYP_NEW', '3000', 1], ['SYP', '7000.00', 1]) }));
    mount(<FinanceDashboardPage />);
    expect([...(await card('available')).children].map((x) => x.textContent)).toEqual(['\u20663,000 SYP\u2069', '\u20667,000 SYP\u2069 (حُفظ قبل التغيير)']);
  });
});

describe('settlements list', () => {
  const sums = (currency: string, codTotal: string, chargesTotal: string, adjustmentsTotal: string, net: string) => ({ currency, codTotal, chargesTotal, adjustmentsTotal, net });
  const single = { codTotal: null, chargesTotal: null, adjustmentsTotal: null, net: null };

  it('the totals have a line per currency, each with who owes', async () => {
    settlementsApi.list.mockResolvedValue(page({ totals: { count: 2, ...single, parts: [sums('SYP_NEW', '3000', '520', '0', '-2480'), sums('USD', '10.00', '95.00', '0.00', '85.00')] } }));
    mount(<SettlementsPage />);
    const strip = await screen.findByTestId('settlement-list-totals');
    expect(strip).toHaveTextContent('3,000 SYP');
    expect(strip).toHaveTextContent('$10.00');
    const net = screen.getByTestId('settlement-list-net');
    expect([...net.children].map((x) => x.textContent)).toEqual(['-2,480 SYPEmdad owes clients', '$85.00Clients owe Emdad']);
  });

  it('3: dollars alone look as before', async () => {
    const dollars = { codTotal: '10.00', chargesTotal: '95.00', adjustmentsTotal: '0.00', net: '85.00' };
    settlementsApi.list.mockResolvedValue(page({ totals: { count: 1, ...dollars, parts: [{ currency: 'USD', ...dollars }] } }));
    mount(<SettlementsPage />);
    expect(await screen.findByTestId('settlement-list-net')).toHaveTextContent(/^85\.00$/);
    expect(screen.getByTestId('settlement-list-totals')).toHaveTextContent('$10.00');
    expect(screen.getByTestId('settlement-list-totals')).toHaveTextContent('Clients owe Emdad');
  });

  it('a settlement with both currencies says beside each amount if it is paid or open', async () => {
    settlementsApi.list.mockResolvedValue(page({ total: 1, items: [{ ...settlement, parts: [part('SYP_NEW', '3000', 'R-1'), part('USD', '45.50')] }] }));
    mount(<SettlementsPage />);
    const amounts = await screen.findAllByTestId('settlement-row-amount');
    expect(amounts[0].parentElement).toHaveTextContent('Paid');
    expect(amounts[1].parentElement).toHaveTextContent('Open');
  });

  it('no such word on a draft or on a settlement in one currency: its status says it', async () => {
    settlementsApi.list.mockResolvedValue(page({ total: 2, items: [
      { ...settlement, status: 'draft', parts: [part('SYP_NEW', '3000'), part('USD', '45.50')] },
      { ...settlement, id: 's2', parts: [part('SYP_NEW', '700')] },
    ] }));
    mount(<SettlementsPage />);
    for (const a of await screen.findAllByTestId('settlement-row-amount')) expect(a.parentElement).not.toHaveTextContent(/Paid|Open/);
  });

  it('5: the currency filter asks the server, shows a tag, and Reset clears it', async () => {
    mount(<SettlementsPage />);
    await waitFor(() => expect(settlementsApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ currency: undefined })));
    fireEvent.change(screen.getByTestId('settlements-currency-filter'), { target: { value: 'SYP' } });
    await waitFor(() => expect(settlementsApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ currency: 'SYP', page: 1 })));
    fireEvent.click(screen.getByTestId('settlements-reset-filters'));
    await waitFor(() => expect(settlementsApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ currency: undefined })));
  });
});
