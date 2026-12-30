// @vitest-environment jsdom
/** D-181 (B11): the shop's own pages with SYP orders. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', role: 'client_admin', fullName: 'Shop' } }) }));

import { apiClient } from '../services/apiClient';
import { BillingPage } from './BillingPage';
import { DashboardPage } from './DashboardPage';
import { EcommerceOrderDetailPage } from './EcommerceOrderDetailPage';
import { EcommerceOrdersPage } from './EcommerceOrdersPage';

(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
type Answers = Record<string, unknown>;
const EMPTY = { items: [], total: 0, limit: 50, offset: 0, statusCounts: {}, byStatus: {}, counts: {}, summary: { orderCount: 0, totalCodAmount: '0', totals: [] } };

/** Opens a page; `answers` holds what the server says, by the end of the address. */
function open(page: ReactElement, answers: (url: string, params: Answers) => unknown, ar = false, path = '/', route = '/') {
  window.localStorage.setItem('client-ui-language', ar ? 'AR' : 'EN');
  document.documentElement.dir = ar ? 'rtl' : 'ltr';
  vi.spyOn(apiClient, 'get').mockImplementation((async (url: string, config?: { params?: Answers }) => ({ data: answers(url, config?.params ?? {}) ?? EMPTY })) as never);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={page} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.localStorage.clear(); document.documentElement.dir = 'ltr'; });

const order = (over: object) => ({
  id: 'o1', orderNumber: 'OMS-1', status: 'processing', recipientName: 'Sami', destinationAddress: 'x', requiredShipDate: '2026-12-30', createdAt: '2026-12-28T00:00:00Z', updatedAt: '2026-12-28T00:00:00Z',
  paymentMethod: 'COD', subtotal: '3000', codAmount: '3000', total: '3000', currency: 'SYP_NEW', shippingFee: '300', shippingFeeState: 'estimate', lines: [], timeline: [], ...over,
});
const openOrder = (over: object, ar = false) =>
  open(<EcommerceOrderDetailPage />, (url) => (/orders\/o1$/.test(url) ? order(over) : /timeline/.test(url) ? [] : undefined), ar, '/ecommerce-orders/o1', '/ecommerce-orders/:id');
const NOTHING_FOREIGN = /\$|USD|SYP_NEW|2\.5/;

describe('one order', () => {
  it.each([
    [false, '300', 'estimate', '300 SYP', 'Estimate. The final amount is set at the settlement'],
    [true, '300', 'estimate', '\u2066300 SYP\u2069', 'تقديري، المبلغ النهائي عند التسوية'],
    [false, '350', 'final', '350 SYP', 'Final'],
    [true, '350', 'final', '\u2066350 SYP\u2069', 'نهائي'],
  ])('Arabic %s: %s %s', async (ar, shippingFee, shippingFeeState, amount, words) => {
    openOrder({ shippingFee, shippingFeeState }, ar);
    const cell = await screen.findByTestId('client-order-shipping-fee');
    expect(cell).toHaveTextContent(amount);
    expect(cell).toHaveTextContent(words);
    expect(screen.getAllByText(ar ? '\u20663,000 SYP\u2069' : '3,000 SYP').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(NOTHING_FOREIGN);
  });
  it.each([[false, 'Calculated at the settlement'], [true, 'يُحسب عند التسوية']])('no estimate is possible: said in words, never 0 (Arabic %s)', async (ar, words) => {
    openOrder({ shippingFee: null, shippingFeeState: 'at_settlement' }, ar);
    const cell = await screen.findByTestId('client-order-shipping-fee');
    expect(cell).toHaveTextContent(words);
    expect(cell).not.toHaveTextContent(/0/);
  });
  it('cancelled and never charged: a dash', async () => {
    openOrder({ status: 'cancelled', shippingFee: null, shippingFeeState: null });
    expect(await screen.findByTestId('client-order-shipping-fee')).toHaveTextContent('—');
  });
  it('a dollar order: as before', async () => {
    openOrder({ currency: 'USD', subtotal: '30', shippingFee: '2.5', shippingFeeState: undefined });
    expect(await screen.findByText('2.5 USD')).toBeInTheDocument();
    expect(screen.getByText('30 USD')).toBeInTheDocument();
  });
});

describe('the list', () => {
  it.each([[false, '3,000 SYP'], [true, '\u20663,000 SYP\u2069']])('the COD of each order in its own currency (Arabic %s)', async (ar, lira) => {
    open(<EcommerceOrdersPage />, (url) => (/\/oms\/orders$/.test(url) ? { ...EMPTY, total: 2, items: [order({}), order({ id: 'o2', orderNumber: 'OMS-2', currency: 'USD', codAmount: '30' })] } : undefined), ar);
    const cells = await screen.findAllByTestId('client-order-cod');
    expect(cells.map((c) => c.textContent)).toEqual([lira, '30.00 USD']);
  });
});

describe('the dashboard', () => {
  const totals: Record<string, object[]> = {
    pending: [{ currency: 'USD', amount: '45.50' }, { currency: 'SYP', amount: '3000' }],
    collected: [{ currency: 'SYP', amount: '2000' }],
    settled: [],
  };
  const codReport = (rows: object[]) => ({ ...EMPTY, summary: { orderCount: 1, totalCodAmount: String((rows as Array<{ currency: string; amount: string }>).find((r) => r.currency === 'USD')?.amount ?? 0), totals: rows } });
  const answers = (pick: (status: string) => object[]) => (url: string, params: Answers) =>
    /cod-report/.test(url) ? codReport(pick(String(params.codStatus)))
      : /\/oms\/orders$/.test(url) ? { ...EMPTY, total: 1, items: [order({ status: 'waiting_for_confirmation' })] } : undefined;
  const card = async (label: string) => {
    const all = await screen.findAllByText(label);
    return all.at(-1)!.parentElement!;
  };

  it('both currencies: a total for each, never one sum', async () => {
    open(<DashboardPage />, answers((s) => totals[s] ?? []));
    await vi.waitFor(async () => expect(await card('Total COD')).toHaveTextContent('$45.50'));
    expect(await card('Total COD')).toHaveTextContent('5,000 SYP');
    expect(await card('Collected, ready to withdraw')).toHaveTextContent('2,000 SYP');
    expect(document.body.textContent).not.toMatch(/5,?045|3,?045|SYP_NEW/);
  });
  it('dollars alone: as before', async () => {
    open(<DashboardPage />, answers((s) => (s === 'pending' ? [{ currency: 'USD', amount: '45.50' }] : [])));
    await vi.waitFor(async () => expect(await card('Total COD')).toHaveTextContent('45.5 USD'));
    expect(await card('Collected, ready to withdraw')).toHaveTextContent('0 USD');
  });
});

describe('the subscription page', () => {
  const plan = { id: 'p', active: true, cycleLengthDays: 30, reservedVolume: '10', reservedWeight: '10' };
  const summary = (over: object, usage: object[]) => ({
    accountStatus: 'active', company: { id: 'c', name: 'Shop', status: 'active' }, plan: { ...plan, ...over }, currentCycle: null, daysRemaining: 20,
    reservedVolume: '10', reservedWeight: '10', currentInvoice: null, nextBillingDate: '2027-01-20T00:00:00Z', usage,
  });
  const openBilling = (body: object) => open(<BillingPage />, (url) => (/billing\/summary/.test(url) ? body : undefined));

  it('switch on SYP: the name, the dates and the usage, and no price, percentage or order fee', async () => {
    openBilling(summary({}, [{ type: 'oms', orders: 3, units: '4', weightKg: '3' }]));
    expect(await screen.findByText('Monthly Plan')).toBeInTheDocument();
    expect(screen.getByText('Next billing')).toBeInTheDocument();
    expect(screen.getByText('Current resource usage')).toBeInTheDocument();
    for (const gone of ['Price', 'COD fee', 'Your order fees']) expect(screen.queryByText(gone)).toBeNull();
    expect(screen.queryByTestId('client-plan-rates')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\$|USD|%/);
  });
  it('switch on dollars: as before', async () => {
    const rule = { basePrice: '2.00', baseWeightKg: '5', baseUnits: '3' };
    openBilling(summary({ fixedSubscriptionFee: '10.00', codFeePercent: '9', rules: { oms: rule, inbound: rule, outbound: rule } }, [{ type: 'oms', orders: 3, units: '4', weightKg: '3', fulfillmentFees: '6.00' }]));
    expect(await screen.findByText('9% of collected COD')).toBeInTheDocument();
    expect(screen.getByText('Price').parentElement).toHaveTextContent('10 USD');
    expect(within(screen.getByTestId('client-plan-rates')).getByTestId('client-plan-rate-oms')).toHaveTextContent('$2.00');
  });
});
