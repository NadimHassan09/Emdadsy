// @vitest-environment jsdom
/** D-175 (task B5): each currency of a settlement is paid in its own block; a paid block is closed. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settlementsApi = vi.hoisted(() => ({ get: vi.fn(), list: vi.fn(), eligible: vi.fn(), leftOut: vi.fn(), settle: vi.fn(), cancel: vi.fn() }));
const auth = vi.hoisted(() => ({ role: 'super_admin' }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../api/settlements', () => ({ SettlementsApi: settlementsApi }));
vi.mock('../../api/companies', () => ({ CompaniesApi: { list: vi.fn(async () => [{ id: 'c1', name: 'Acme' }]) } }));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role: auth.role } }) }));
vi.mock('../../components/ToastProvider', () => ({ useToast: () => toast }));
vi.mock('../../components/finance/FinanceNav', () => ({ FinanceNav: () => null }));

import { SettlementDetailPage } from './SettlementDetailPage';
import { SettlementPrintPage } from './SettlementPrintPage';
import { SettlementsPage } from './SettlementsPage';

type Currency = 'SYP_NEW' | 'USD';
const paid = (reference: string) => ({ reference, paidAt: '2026-12-28T10:00:00Z' });

function part(currency: Currency, payment: object | null) {
  const net = currency === 'USD' ? '45.50' : '3000';
  const row = {
    id: `l-${currency}`, lineType: 'oms_order', table: 'oms', description: `Order ${currency}`, occurredAt: null, codAmount: net, fulfillmentFee: '0', shippingFee: '0', codFee: '0',
    subscriptionFee: '0', adjustment: '0', net: `-${net}`, reason: null, recipient: 'R', products: 'P', orderStatus: 'delivered', carrierCost: null, margin: null, flags: [],
  };
  return {
    currency, lines: 1, codTotal: net, chargesTotal: '0', adjustmentsTotal: '0', net, adminAmount: `-${net}`, whoOwes: 'emdad_owes_client', payment,
    statement: {
      audience: 'admin',
      summary: { codCollected: net, charges: '0', adjustments: '0', net: `-${net}`, whoOwes: 'emdad_owes_client' },
      overview: { lineCount: 1, byTable: [{ key: 'oms', count: 1, net: `-${net}` }], net: `-${net}` },
      cod: { rows: [], total: net, codFeeTotal: '0' },
      fees: { fulfillment: '0', shipping: '0', codFee: '0', subscription: '0', total: '0' },
      tables: [{ key: 'oms', columns: ['recipient', 'codAmount', 'net'], rows: [row], net: `-${net}` }],
      reconciles: true,
    },
  };
}

/** An issued settlement; `payments`: what was paid, null for an open part. */
function issued(payments: Partial<Record<Currency, object | null>>, over: object = {}) {
  const currencies = (['SYP_NEW', 'USD'] as const).filter((c) => c in payments);
  const parts = currencies.map((c) => part(c, payments[c] ?? null));
  const alone = parts.length === 1 && parts[0].currency === 'USD' ? parts[0] : null;
  const lines = currencies.map((currency) => ({ id: `l-${currency}`, lineType: 'oms_order', description: `Order ${currency}`, currency, net: '1', removedAt: null, sourceChangedAt: null }));
  return {
    id: 's1', companyId: 'c1', number: 'STL-2026-00001', status: 'issued', periodFrom: null, periodTo: null, notes: null, paymentReference: null, createdAt: '2026-12-28T00:00:00Z',
    issuedAt: '2026-12-28T00:00:00Z', settledAt: null, cancelledAt: null, cancelReason: null, company: { id: 'c1', name: 'Acme' }, events: [], lineCount: parts.length, rate: null,
    lines,
    codTotal: null, chargesTotal: null, adjustmentsTotal: null, net: null, adminAmount: null, whoOwes: null, statement: null, ...(alone ? { ...alone, lines } : {}), parts, ...over,
  };
}
const open = () => issued({ SYP_NEW: null, USD: null });
const half = () => issued({ SYP_NEW: paid('R-1'), USD: null });

function mount(path = '/finance/settlements/s1') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/finance/settlements" element={<SettlementsPage />} />
          <Route path="/finance/settlements/:id" element={<SettlementDetailPage />} />
          <Route path="/finance/settlements/:id/print" element={<SettlementPrintPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const block = (c: 'SYP' | 'USD') => screen.findByTestId(`settlement-part-${c}`);

beforeEach(() => {
  vi.clearAllMocks();
  auth.role = 'super_admin';
  settlementsApi.eligible.mockResolvedValue([]);
  settlementsApi.leftOut.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('D-175 paying each currency on the settlement page', () => {
  it('two open parts: each block has its own reference and Pay button; paying the SYP sends only the SYP', async () => {
    settlementsApi.get.mockResolvedValueOnce(open()).mockResolvedValue(half());
    settlementsApi.settle.mockResolvedValue(half());
    mount();
    const lira = within(await block('SYP'));
    const dollars = within(await block('USD'));
    expect(screen.queryByTestId('settlement-settle')).toBeNull();
    expect(lira.getByRole('button', { name: 'Mark SYP paid (final)' })).toBeDisabled();
    fireEvent.change(lira.getByLabelText('Payment reference'), { target: { value: ' R-1 ' } });
    expect(dollars.getByLabelText('Payment reference')).toHaveValue('');
    expect(dollars.getByRole('button', { name: 'Mark dollars paid (final)' })).toBeDisabled();
    fireEvent.click(lira.getByRole('button', { name: 'Mark SYP paid (final)' }));
    await waitFor(() => expect(screen.getByTestId('settlement-status')).toHaveTextContent('Issued. SYP paid, dollars open'));
    expect(settlementsApi.settle).toHaveBeenCalledWith('s1', 'R-1', 'SYP');
    expect(within(await block('SYP')).getByTestId('settlement-part-payment')).toHaveTextContent('Paid · R-1 · 2026-12-28');
  });

  it('the SYP is paid: its block has no field and no line buttons; the dollar block keeps both; Cancel can still be pressed', async () => {
    settlementsApi.get.mockResolvedValue(half());
    settlementsApi.cancel.mockRejectedValue(new Error('refused'));
    mount();
    const lira = within(await block('SYP'));
    const dollars = within(await block('USD'));
    expect(lira.queryByRole('textbox')).toBeNull();
    expect(lira.queryByTestId('settlement-line-remove')).toBeNull();
    expect(dollars.getByTestId('settlement-line-remove')).toBeInTheDocument();
    expect(dollars.getByLabelText('Payment reference')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('settlement-cancel-reason'), { target: { value: 'wrong period' } });
    fireEvent.click(screen.getByTestId('settlement-cancel'));
    await waitFor(() => expect(settlementsApi.cancel).toHaveBeenCalledWith('s1', 'wrong period'));
    fireEvent.change(dollars.getByLabelText('Payment reference'), { target: { value: 'R-2' } });
    fireEvent.click(dollars.getByRole('button', { name: 'Mark dollars paid (final)' }));
    await waitFor(() => expect(settlementsApi.settle).toHaveBeenCalledWith('s1', 'R-2', 'USD'));
  });

  it('the dollars are paid: a custom line goes to the open part, in SYP, and nobody is asked for the currency', async () => {
    settlementsApi.get.mockResolvedValue(issued({ SYP_NEW: null, USD: paid('R-2') }));
    mount();
    fireEvent.change(await screen.findByTestId('settlement-custom-description'), { target: { value: 'Gift' } });
    fireEvent.change(screen.getByTestId('settlement-custom-amount'), { target: { value: '5' } });
    fireEvent.change(screen.getByTestId('settlement-custom-reason'), { target: { value: 'agreed' } });
    expect(screen.getByTestId('settlement-status')).toHaveTextContent('Issued. Dollars paid, SYP open');
    expect(screen.queryByTestId('settlement-custom-currency')).toBeNull();
    expect(screen.getByLabelText('Amount (SYP)')).toHaveValue('5');
    expect(screen.getByTestId('settlement-custom-add')).toBeEnabled();
  });

  it.each(['SYP_NEW', 'USD'] as const)('%s alone: one reference and one button, as before', async (currency) => {
    settlementsApi.get.mockResolvedValue(issued({ [currency]: null }));
    settlementsApi.settle.mockResolvedValue(issued({ [currency]: null }));
    mount();
    fireEvent.change(await screen.findByTestId('settlement-payment-reference'), { target: { value: 'BANK-1' } });
    expect(screen.getAllByLabelText('Payment reference')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /paid \(final\)/ })).toBeNull();
    fireEvent.click(screen.getByTestId('settlement-settle'));
    await waitFor(() => expect(settlementsApi.settle).toHaveBeenCalledWith('s1', 'BANK-1'));
  });

  it('settled: each block shows its own reference and nothing can be paid; the history says which currency was paid', async () => {
    const events = [
      { id: 'e1', action: 'currency_paid', reason: null, createdAt: '2026-12-28T10:00:00Z', actorName: 'Rana', details: { currency: 'SYP_NEW', paymentReference: 'R-1', net: '3000', codSettled: 1 } },
      { id: 'e2', action: 'currency_paid', reason: null, createdAt: '2026-12-28T11:00:00Z', actorName: null, details: { currency: 'USD', paymentReference: 'R-2', net: '45.50', codSettled: 1 } },
    ];
    settlementsApi.get.mockResolvedValue(issued({ SYP_NEW: paid('R-1'), USD: paid('R-2') }, { status: 'settled', paymentReference: 'SYP: R-1 / USD: R-2', events }));
    mount();
    expect(within(await block('SYP')).getByTestId('settlement-part-payment')).toHaveTextContent('Paid · R-1');
    expect(within(await block('USD')).getByTestId('settlement-part-payment')).toHaveTextContent('Paid · R-2');
    expect(screen.queryByRole('button', { name: /paid \(final\)/ })).toBeNull();
    expect(screen.getByTestId('settlement-status')).toHaveTextContent('Settled · Payment: SYP: R-1 / USD: R-2');
    expect(screen.getByTestId('settlement-history')).toHaveTextContent('SYP paid: R-1 · Rana');
    expect(screen.getByTestId('settlement-history')).toHaveTextContent('Dollars paid: R-2');
  });

  it('somebody who only reads, and a draft: nothing to pay', async () => {
    auth.role = 'viewer';
    settlementsApi.get.mockResolvedValue(open());
    const first = mount();
    await block('SYP');
    expect(screen.queryByLabelText('Payment reference')).toBeNull();
    first.unmount();
    auth.role = 'super_admin';
    settlementsApi.get.mockResolvedValue({ ...open(), status: 'draft' });
    mount();
    await block('SYP');
    expect(screen.queryByLabelText('Payment reference')).toBeNull();
  });

  it('in Arabic', async () => {
    window.localStorage.setItem('wms-ui-language', 'AR');
    settlementsApi.get.mockResolvedValue(half());
    mount();
    expect(within(await block('USD')).getByRole('button', { name: 'تأكيد دفع الدولار (نهائي)' })).toBeInTheDocument();
    expect(screen.getByTestId('settlement-status')).toHaveTextContent('صادرة. الليرة السورية مدفوعة والدولار مفتوح');
  });
});

describe('D-175 a half paid settlement elsewhere', () => {
  it('the list marks what is paid, only while the other currency is open', async () => {
    settlementsApi.list.mockResolvedValue({
      items: [half(), { ...issued({ SYP_NEW: paid('R-1'), USD: paid('R-2') }, { status: 'settled' }), id: 's2', number: 'STL-2026-00002' }, { ...open(), id: 's3', number: 'STL-2026-00003' }],
      total: 3, page: 1, limit: 25, totals: null,
    });
    mount('/finance/settlements');
    const row = (await screen.findByText('STL-2026-00001')).closest('tr')!;
    expect(within(row).getByText('SYP paid')).toBeInTheDocument();
    expect(screen.getAllByText(/^(SYP|Dollars) paid$/)).toHaveLength(1);
  });

  it('the printed Emdad copy says what is paid and with which reference', async () => {
    settlementsApi.get.mockResolvedValue(half());
    mount('/finance/settlements/s1/print');
    const area = await screen.findByTestId('settlement-print-area');
    expect(area).toHaveTextContent('Issued. SYP paid, dollars open');
    expect(area).toHaveTextContent('SYP: R-1');
  });
});
