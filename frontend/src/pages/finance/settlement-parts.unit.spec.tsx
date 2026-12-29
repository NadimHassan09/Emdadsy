// @vitest-environment jsdom
/** D-171 (task B1): staff pages show lira and dollars side by side and never add them. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settlementsApi = vi.hoisted(() => ({ get: vi.fn(), list: vi.fn(), eligible: vi.fn(), leftOut: vi.fn(), create: vi.fn() }));
const preview = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../api/settlements', () => ({ SettlementsApi: settlementsApi }));
vi.mock('../../api/finance', () => ({ EligibilityApi: { preview } }));
vi.mock('../../api/companies', () => ({ CompaniesApi: { list: vi.fn(async () => [{ id: 'c1', name: 'Acme' }]) } }));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'super_admin' } }) }));
vi.mock('../../components/ToastProvider', () => ({ useToast: () => toast }));
vi.mock('../../components/finance/FinanceNav', () => ({ FinanceNav: () => null }));

import { EligibleItemsPage } from './EligibleItemsPage';
import { SettlementDetailPage } from './SettlementDetailPage';
import { SettlementPrintPage } from './SettlementPrintPage';
import { SettlementsPage } from './SettlementsPage';

function mount(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/finance/settlements" element={<SettlementsPage />} />
          <Route path="/finance/settlements/:id" element={<SettlementDetailPage />} />
          <Route path="/finance/settlements/:id/print" element={<SettlementPrintPage />} />
          <Route path="/finance/eligibility" element={<EligibleItemsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function statement(cod: string) {
  const net = `-${cod}`;
  return {
    audience: 'admin',
    summary: { codCollected: cod, charges: '0', adjustments: '0', net, whoOwes: 'emdad_owes_client' },
    overview: { lineCount: 1, byTable: [{ key: 'oms', count: 1, net }], net },
    cod: { rows: [], total: cod, codFeeTotal: '0' },
    fees: { fulfillment: '0', shipping: '0', codFee: '0', subscription: '0', total: '0' },
    tables: [],
    reconciles: true,
  };
}
const part = (currency: 'USD' | 'SYP_NEW', cod: string) => ({
  currency, lines: 1, codTotal: cod, chargesTotal: '0', adjustmentsTotal: '0', net: cod, adminAmount: `-${cod}`, whoOwes: 'emdad_owes_client', payment: null, statement: statement(cod),
});
const base = {
  id: 's1', companyId: 'c1', number: 'STL-2026-00001', status: 'draft', periodFrom: null, periodTo: null, notes: null, paymentReference: null,
  createdAt: '2026-12-28T00:00:00Z', issuedAt: null, settledAt: null, cancelledAt: null, cancelReason: null, company: { id: 'c1', name: 'Acme' }, lines: [], events: [],
};
const both = {
  ...base, lineCount: 2, codTotal: null, chargesTotal: null, adjustmentsTotal: null, net: null, adminAmount: null, whoOwes: null, statement: null,
  parts: [part('SYP_NEW', '3000'), part('USD', '45.50')],
};
const dollars = {
  ...base, lineCount: 1, codTotal: '45.50', chargesTotal: '0.00', adjustmentsTotal: '0.00', net: '45.50', adminAmount: '-45.50', whoOwes: 'emdad_owes_client',
  statement: statement('45.50'), parts: [part('USD', '45.50')],
};
const MIXED = /3[,.]?045/;
const page = () => document.body.textContent ?? '';

beforeEach(() => {
  settlementsApi.eligible.mockResolvedValue([]);
  settlementsApi.leftOut.mockResolvedValue([]);
});
afterEach(cleanup);

describe('D-171 the settlement page', () => {
  it('one block per currency, lira first, each with its own total and statement', async () => {
    settlementsApi.get.mockResolvedValue(both);
    mount('/finance/settlements/s1');
    const blocks = await screen.findAllByTestId(/^settlement-part-/);
    expect(blocks.map((b) => b.dataset.testid)).toEqual(['settlement-part-SYP', 'settlement-part-USD']);
    expect(blocks[0]).toHaveTextContent('3,000 SYP');
    expect(within(blocks[0]).getByTestId('settlement-owes')).toHaveTextContent('Emdad owes the client 3,000 SYP');
    expect(within(blocks[1]).getByTestId('settlement-owes')).toHaveTextContent('Emdad owes the client $45.50');
    expect(blocks.map((b) => within(b).getAllByTestId('settlement-statement').length)).toEqual([1, 1]);
    expect(page()).not.toMatch(MIXED);
    expect(page()).not.toMatch(/SYP_NEW|NaN|null/);
  });

  it('dollars alone: the page as it was, without a block title', async () => {
    settlementsApi.get.mockResolvedValue(dollars);
    mount('/finance/settlements/s1');
    expect(await screen.findByTestId('settlement-net')).toHaveTextContent(/^45\.50$/);
    expect(screen.getByTestId('settlement-owes')).toHaveTextContent('Emdad owes the client $45.50');
    expect(screen.queryByTestId(/^settlement-part-/)).toBeNull();
  });

  it('left out: each order with its reason; "Needs attention" only for a missing fee', async () => {
    settlementsApi.get.mockResolvedValue(dollars);
    const lira = { sourceType: 'oms_order', sourceId: 'o1', code: 'no_rate', description: 'Order OMS-1', reason: { en: 'There is no exchange rate. A super admin sets it on the Carriers page.', ar: '' } };
    settlementsApi.leftOut.mockResolvedValue([lira]);
    const first = mount('/finance/settlements/s1');
    const box = await screen.findByTestId('settlement-left-out');
    expect(box).toHaveTextContent('1 order(s) left out');
    expect(box).toHaveTextContent('Order OMS-1 · There is no exchange rate. A super admin sets it on the Carriers page.');
    expect(box).not.toHaveTextContent(/fee missing/i);
    expect(screen.queryByTestId('settlement-left-out-link')).toBeNull();
    first.unmount();
    settlementsApi.leftOut.mockResolvedValue([lira, { ...lira, sourceId: 'o2', code: 'fee_rule_missing', reason: { en: 'Fee missing', ar: '' } }]);
    mount('/finance/settlements/s1');
    expect(await screen.findByTestId('settlement-left-out-link')).toBeInTheDocument();
  });

  it('the printed Emdad copy has both blocks and no common total', async () => {
    settlementsApi.get.mockResolvedValue(both);
    mount('/finance/settlements/s1/print');
    const result = await screen.findByTestId('settlement-print-result');
    expect(result).toHaveTextContent('Emdad owes the client 3,000 SYP');
    expect(result).toHaveTextContent('Emdad owes the client $45.50');
    expect(screen.getAllByTestId('settlement-statement')).toHaveLength(2);
    expect(page()).not.toMatch(MIXED);
  });
});

describe('D-171 the list of settlements', () => {
  it('a row with two currencies shows two amounts', async () => {
    settlementsApi.list.mockResolvedValue({ items: [both], total: 1, page: 1, limit: 25, totals: null });
    mount('/finance/settlements');
    const amounts = await screen.findAllByTestId('settlement-row-amount');
    expect(amounts.map((a) => a.textContent)).toEqual([expect.stringContaining('3,000 SYP'), expect.stringContaining('$45.50')]);
    expect(page()).not.toMatch(MIXED);
    expect(page()).not.toMatch(/\$0\.00/);
  });
});

describe('D-171 the page of eligible items', () => {
  const item = (over: object) => ({
    kind: 'oms', basis: 'oms_delivered_cod_available', eligibleAt: '2026-12-28T00:00:00Z', leftWarehouseAt: null, outboundOrderId: null, status: 'delivered', paymentMethod: 'COD',
    shippingFee: '2.50', price: { snapshotId: 'p', fulfillmentFee: '1.00', codFeePercent: '1.00', weightKg: '1', units: '1', fixedAt: '2026-12-28T00:00:00Z' }, flags: [], ...over,
  });
  const cod = (currentAmount: string, currency: string) => ({ codRecordId: 'r', currentAmount, currency, availableAt: null });

  it('every row has its currency, also a prepaid one; one COD total per currency', async () => {
    preview.mockResolvedValue({
      companyId: 'c1',
      items: [
        item({ sourceId: 'a', orderNumber: 'OMS-1', currency: 'USD', cod: cod('45.50', 'USD') }),
        item({ sourceId: 'b', orderNumber: 'OMS-2', currency: 'SYP_NEW', cod: cod('3000', 'SYP_NEW') }),
        item({ sourceId: 'c', orderNumber: 'OMS-3', currency: 'SYP_NEW', cod: null }),
      ],
      totals: { count: 3, byKind: {}, fulfillmentFees: '3.00', shippingFees: '7.50', cod: null, codByCurrency: [{ currency: 'USD', amount: '45.50' }, { currency: 'SYP_NEW', amount: '3000' }], withoutPrice: 0 },
      excluded: [],
    });
    mount('/finance/eligibility');
    const client = screen.getByRole('combobox', { name: 'Client' });
    fireEvent.click(client);
    fireEvent.change(client, { target: { value: 'acm' } });
    await waitFor(() => expect(screen.getByRole('option', { name: 'Acme' })).toBeInTheDocument());
    fireEvent.keyDown(client, { key: 'Enter' });
    await screen.findByText('OMS-1');
    expect(screen.getAllByTestId('eligible-currency').map((c) => c.textContent).sort()).toEqual(['SYP', 'SYP', 'USD']);
    expect(screen.getByText('3,000 SYP (fee 1.00%)')).toBeInTheDocument();
    expect(screen.queryByText(/not ready yet/)).toBeNull();
    const totals = screen.getByTestId('eligibility-totals');
    expect(totals).toHaveTextContent('45.50 USD');
    expect(totals).toHaveTextContent('3,000 SYP');
    expect(page()).not.toMatch(MIXED);
    expect(page()).not.toMatch(/SYP_NEW/);
  });
});

describe('D-174 the settlements list', () => {
  it('marks only the settlement that has a special exchange rate', async () => {
    settlementsApi.list.mockResolvedValue({
      items: [{ ...both, ownSypPerUsd: '130.000000' }, { ...dollars, id: 's2', number: 'STL-2026-00002', ownSypPerUsd: null }],
      total: 2, page: 1, limit: 25,
    });
    mount('/finance/settlements');
    const special = (await screen.findByText('STL-2026-00001')).closest('tr')!;
    expect(within(special).getByText('Special rate')).toBeInTheDocument();
    expect(screen.getAllByText('Special rate')).toHaveLength(1);
  });
});
