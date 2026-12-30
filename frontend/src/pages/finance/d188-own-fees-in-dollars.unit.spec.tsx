// @vitest-environment jsdom
/** D-188: where a super admin reads Emdad's charges on lira orders, the dollars stand under the lira: page, printed copy, lists. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settlementsApi = vi.hoisted(() => ({ get: vi.fn(), list: vi.fn(), eligible: vi.fn(), leftOut: vi.fn(), dashboard: vi.fn() }));
vi.mock('../../api/settlements', () => ({ SettlementsApi: settlementsApi }));
vi.mock('../../api/companies', () => ({ CompaniesApi: { list: vi.fn(async () => [{ id: 'c1', name: 'Acme' }]) } }));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'super_admin' } }) }));
vi.mock('../../components/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('../../components/finance/FinanceNav', () => ({ FinanceNav: () => null }));

import { FinanceDashboardPage } from './FinanceDashboardPage';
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
          <Route path="/finance/settlements/dashboard" element={<FinanceDashboardPage />} />
          <Route path="/finance/settlements/:id" element={<SettlementDetailPage />} />
          <Route path="/finance/settlements/:id/print" element={<SettlementPrintPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const FEES = { codFee: '0.21', shipping: '2.50', packing: '1.00', subscription: '0.00' };
const row = {
  id: 'l1', lineType: 'oms_order', table: 'oms', description: 'Order OMS-1', occurredAt: null, codAmount: '3000', codFee: '30', shippingFee: '350', fulfillmentFee: '140',
  subscriptionFee: '0', adjustment: '0', net: '-2480', reason: null, recipient: 'Nadim', products: 'Shoes', orderStatus: 'delivered', carrierCost: null, margin: null, flags: [],
};
const statement = {
  audience: 'admin', summary: { codCollected: '3000', charges: '520', adjustments: '0', net: '-2480', whoOwes: 'emdad_owes_client' },
  overview: { lineCount: 1, byTable: [{ key: 'oms', count: 1, net: '-2480' }], net: '-2480' },
  cod: { rows: [], total: '3000', codFeeTotal: '30' },
  fees: { fulfillment: '140', shipping: '350', codFee: '30', subscription: '0', total: '520' },
  tables: [{ key: 'oms', columns: ['codAmount', 'codFee', 'shippingFee', 'fulfillmentFee', 'net'], rows: [row], net: '-2480' }], reconciles: true,
};
const money = { currency: 'SYP_NEW', codTotal: '3000', chargesTotal: '520', adjustmentsTotal: '0', net: '2480', adminAmount: '-2480', whoOwes: 'emdad_owes_client' };
/** `dollars` false: what a warehouse manager receives. */
const settlement = (dollars: boolean) => ({
  id: 's1', companyId: 'c1', number: 'STL-2026-00001', status: 'issued', periodFrom: null, periodTo: null, notes: null, paymentReference: null,
  createdAt: '2026-12-30T00:00:00Z', issuedAt: null, settledAt: null, cancelledAt: null, cancelReason: null, company: { id: 'c1', name: 'Acme' }, events: [],
  codTotal: null, chargesTotal: null, adjustmentsTotal: null, net: null, adminAmount: null, whoOwes: null, statement: null, lineCount: 1,
  lines: [{ ...row, currency: 'SYP_NEW', removedAt: null, sourceChangedAt: null, ...(dollars ? { feesUsd: FEES } : {}) }],
  parts: [{ ...money, lines: 1, payment: null, statement, ...(dollars ? { feesUsd: FEES, chargesUsd: '3.71' } : {}) }],
});
const text = (el: HTMLElement | null) => (el?.textContent ?? '').replace(/\s+/g, ' ');

beforeEach(() => {
  settlementsApi.eligible.mockResolvedValue([]);
  settlementsApi.leftOut.mockResolvedValue([]);
});
afterEach(cleanup);

describe("D-188 Emdad's charges in dollars", () => {
  it('the settlement page: under the total at the top, and in the Fees and Summary tabs', async () => {
    settlementsApi.get.mockResolvedValue(settlement(true));
    mount('/finance/settlements/s1');
    expect(text(await screen.findByTestId('settlement-charges'))).toMatch(/520 SYP\s*\$3\.71/);
    fireEvent.click(screen.getByTestId('statement-tab-fees'));
    expect(text(screen.getByTestId('statement-fees-total'))).toMatch(/520 SYP\s*\$3\.71/);
    fireEvent.click(screen.getByTestId('statement-tab-summary'));
    expect(text(screen.getByTestId('statement-summary-charges'))).toMatch(/520 SYP\s*\$3\.71/);
  });

  it("Emdad's printed copy: every fee and the total", async () => {
    settlementsApi.get.mockResolvedValue(settlement(true));
    mount('/finance/settlements/s1/print');
    const paper = await screen.findByTestId('settlement-print-area');
    for (const amount of ['$2.50', '$1.00', '$0.21', '$3.71']) expect(text(paper)).toContain(amount);
    expect(text(within(paper).getByTestId('statement-table-oms'))).toContain('350 SYP$2.50');
  });

  it('the list: under the total of the charges', async () => {
    const totals = { count: 1, codTotal: null, chargesTotal: null, adjustmentsTotal: null, net: null, parts: [{ ...money, net: '-2480', chargesUsd: '3.71' }] };
    settlementsApi.list.mockResolvedValue({ items: [settlement(true)], total: 1, page: 1, limit: 25, totals });
    mount('/finance/settlements');
    expect((await screen.findByText('$3.71')).closest('b')).toHaveTextContent('520 SYP');
  });

  it('the finance dashboard: under the charges of each settlement', async () => {
    const none = { count: 0, byCurrency: [] };
    settlementsApi.dashboard.mockResolvedValue({
      emdadOwesClients: none, clientsOweEmdad: none, availableUnsettledCod: none, codOnOpenSettlements: none, pendingCod: none, unsettledSubscriptions: none, openAdjustments: none, drafts: 0, issued: 1,
      open: [{ id: 's1', number: 'STL-2026-00001', status: 'issued', company: { id: 'c1', name: 'Acme' }, parts: [{ ...money, chargesUsd: '3.71', paid: false }] }],
    });
    mount('/finance/settlements/dashboard');
    expect((await screen.findAllByText('$3.71')).length).toBeGreaterThan(0);
  });

  it('a manager, whose answer has no dollars, reads the same pages without a dollar sign', async () => {
    settlementsApi.get.mockResolvedValue(settlement(false));
    mount('/finance/settlements/s1');
    expect(text(await screen.findByTestId('settlement-charges'))).toContain('520 SYP');
    expect(document.body.textContent).not.toContain('$');
    cleanup();
    mount('/finance/settlements/s1/print');
    await screen.findByTestId('settlement-print-area');
    expect(document.body.textContent).not.toContain('$');
  });
});
