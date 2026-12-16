// @vitest-environment jsdom
/**
 * Owner 2026-12-16, Finance → Carrier Internal Costs: the filters did not work, only the first 25 of
 * 2,678 shipments could be seen (no pages), and the screen was hard to use on a phone.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { costSourceLabel, paidStatusLabel, providerOptions } from '../../lib/carrier-costs-view';

const listCarrierCosts = vi.fn();
vi.mock('../../api/finance', () => ({
  FinanceApi: { listCarrierCosts: (p: unknown) => listCarrierCosts(p), markCarrierCostPaid: vi.fn() },
}));
vi.mock('../../components/finance/FinanceNav', () => ({ FinanceNav: () => null }));
vi.mock('../../components/AdminListPageShell', () => ({
  AdminListPageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { CarrierCostsPage } from './CarrierCostsPage';

const row = (i: number) => ({
  id: `s${i}`, outboundOrderId: `o${i}`, outboundOrderNumber: `OUT-${i}`, omsOrderId: `m${i}`, omsOrderNumber: `OMS-2026-${1000 + i}`,
  clientName: 'Mr Zakaria', providerCode: 'BABEL_EXPRESS', providerName: 'Babel Express', externalAwb: `26038${i}`, trackingNumber: null,
  shippingCost: '495.00', currency: 'SYP_NEW', shippingCostSource: 'quote', shippingCostEventAt: null, costPaidAt: null, costPaidReference: null,
  createdAt: '2026-12-15T00:00:00Z',
});
const response = (page = 1, limit = 25) => ({
  items: Array.from({ length: 3 }, (_, i) => row(i + (page - 1) * 3)), total: 2678, page, limit, totalPages: Math.ceil(2678 / limit),
  providers: [{ code: 'BABEL_EXPRESS', name: 'Babel Express', count: 1602 }, { code: 'SILA_SY', name: 'Sila-SY.com', count: 1065 }, { code: 'FATIH_CARGO', name: 'Fatih Cargo', count: 11 }],
  counts: { paid: 0, unpaid: 2678 },
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/finance/carrier-costs']}>
        <CarrierCostsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const lastParams = () => listCarrierCosts.mock.calls.at(-1)![0] as Record<string, unknown>;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear?.();
  listCarrierCosts.mockReset();
  listCarrierCosts.mockImplementation(async (p: { page: number; limit: number }) => response(p.page, p.limit));
});
afterEach(cleanup);

describe('labels and options', () => {
  it('CV1 cost sources read as words, not keys', () => {
    expect(costSourceLabel('quote', true)).toBe('عرض سعر الناقل');
    expect(costSourceLabel('poll', false)).toBe('Carrier update');
    expect(costSourceLabel(null, false)).toBe('Not recorded');
  });
  it('CV2 provider options come from the data (with counts); a chosen code stays selectable', () => {
    expect(providerOptions([{ code: 'FATIH_CARGO', name: 'Fatih Cargo', count: 11 }], '')).toEqual([{ value: 'FATIH_CARGO', label: 'Fatih Cargo (11)' }]);
    expect(providerOptions(undefined, 'SILA_SY')).toEqual([{ value: 'SILA_SY', label: 'SILA_SY' }]);
  });
  it('CV3 payment options show their counts, so "Paid (0)" is an answer', () => {
    expect(paidStatusLabel('paid', false, { paid: 0, unpaid: 2678 })).toBe('Paid (0)');
    expect(paidStatusLabel('unpaid', true, { paid: 0, unpaid: 2678 })).toBe('غير مدفوع (2,678)');
  });
});

describe('the page', () => {
  it('CP1 the provider filter offers every real carrier and sends its real code', async () => {
    renderPage();
    const provider = await screen.findByTestId('carrier-costs-provider');
    await waitFor(() => expect(within(provider).getByRole('option', { name: 'Fatih Cargo (11)' })).toBeInTheDocument());
    fireEvent.change(provider, { target: { value: 'SILA_SY' } });
    await waitFor(() => expect(lastParams()).toMatchObject({ providerCode: 'SILA_SY', page: 1 }));
  });

  it('CP2 the payment filter is sent and shows its counts', async () => {
    renderPage();
    const paid = await screen.findByTestId('carrier-costs-paid');
    await waitFor(() => expect(within(paid).getByRole('option', { name: 'Unpaid (2,678)' })).toBeInTheDocument());
    fireEvent.change(paid, { target: { value: 'unpaid' } });
    await waitFor(() => expect(lastParams()).toMatchObject({ paidStatus: 'unpaid' }));
  });

  it('CP3 search waits for a pause, then is sent once', async () => {
    renderPage();
    const box = await screen.findByRole('textbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: 'OMS-2026-10394' } });
    await waitFor(() => expect(lastParams()).toMatchObject({ search: 'OMS-2026-10394' }), { timeout: 2000 });
    expect(listCarrierCosts.mock.calls.filter((c) => (c[0] as { search?: string }).search).length).toBe(1);
  });

  it('CP4 every shipment can be reached: pages and page size', async () => {
    renderPage();
    const bar = await screen.findByTestId('carrier-costs-pagination');
    await waitFor(() => expect(bar).toHaveTextContent('1–25 of 2,678'));
    fireEvent.click(within(bar).getByRole('button', { name: /next/i }));
    await waitFor(() => expect(lastParams()).toMatchObject({ page: 2, limit: 25 }));
    fireEvent.change(within(bar).getByRole('combobox'), { target: { value: '100' } });
    await waitFor(() => expect(lastParams()).toMatchObject({ page: 1, limit: 100 }));
  });

  it('CP5 a phone gets one card per shipment (the wide table is only for md and up)', async () => {
    renderPage();
    const cards = await screen.findByTestId('carrier-costs-cards');
    expect(cards).toHaveClass('md:hidden');
    expect(within(cards).getAllByRole('listitem')).toHaveLength(3);
    expect(cards).toHaveTextContent('OMS-2026-1000');
    expect(cards).toHaveTextContent('Carrier quote');
  });

  it('CP6 an active filter shows as a chip and "Reset all" clears everything', async () => {
    renderPage();
    const paid = await screen.findByTestId('carrier-costs-paid');
    fireEvent.change(paid, { target: { value: 'paid' } });
    await waitFor(() => expect(screen.getByText(/Payment:/, { selector: '.ed-chip-text' })).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('reset-filters'));
    await waitFor(() => expect(lastParams()).toMatchObject({ paidStatus: 'all', page: 1 }));
  });
});
