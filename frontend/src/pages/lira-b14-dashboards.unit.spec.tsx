// @vitest-environment jsdom
/** D-184 (task B14): every amount on a dashboard has one currency, and nothing is added across two. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ business: vi.fn(), oms: vi.fn(), role: 'super_admin' }));
vi.mock('../api/business-dashboard', () => ({ BusinessDashboardApi: { get: h.business } }));
vi.mock('../api/companies', () => ({ CompaniesApi: { list: vi.fn(async () => []) } }));
vi.mock('../api/oms', () => ({ OmsApi: { dashboard: h.oms, orderSummary: vi.fn(async () => ({ total: 0, ordersByStatus: [] })) } }));
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role: h.role } }) }));
vi.mock('../components/dashboard/ShippingFeeCalculator', () => ({ ShippingFeeCalculator: () => null }));
vi.mock('../components/AdminListPageShell', () => ({ AdminListPageShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
// The chart library draws nothing in a test page: its data is what is checked.
vi.mock('recharts', () => {
  const none = () => null;
  const pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    CartesianGrid: none, Legend: none, Line: none, Tooltip: none, XAxis: none, YAxis: none, Pie: none, Cell: none, ResponsiveContainer: pass, PieChart: pass,
    LineChart: ({ data }: { data: Array<{ day: string; revenue: number }> }) => <output data-testid="trend">{data.map((d) => `${d.day}:${d.revenue}`).join(' ')}</output>,
  };
});

import { CarrierPerformanceCard } from '../components/dashboard/CarrierPerformanceCard';
import { OmsOverviewWidget } from '../components/dashboard/OmsOverviewWidget';
import { quoteTotals } from '../lib/shipping-compare';
import { BusinessDashboardPage } from './BusinessDashboardPage';
import { OmsDashboardPage } from './OmsDashboardPage';

const show = (page: ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{page}</MemoryRouter></QueryClientProvider>);
const money = (currency: string, pending: string, collected: string, sales: string, revenueTrend: number | null = null) =>
  ({ currency, codPendingAmount: pending, codCollectedAmount: collected, todaysRevenue: sales, revenueTrend });
const day = (d: string, ...rows: Array<[string, string]>) => ({ day: d, count: 1, revenue: '0', byCurrency: rows.map(([currency, revenue]) => ({ currency, revenue, codPending: '0', codCollected: '0' })) });
const oms = (over: object) => ({
  totalOrders: 2, newOrders: 0, pendingConfirmation: 0, allocatedOrders: 0, picking: 0, packing: 0, outForDelivery: 0, deliveredToday: 0, returns: 0,
  codPending: 0, codCollected: 0, codSettled: 0, ordersToday: 2, pendingApproval: 0, codPendingAmount: '45.00', codCollectedAmount: '0.00', todaysRevenue: '45', ...over,
});
const texts = (el: HTMLElement) => [...el.querySelectorAll('bdi')].map((x) => x.textContent);

beforeEach(() => { h.role = 'super_admin'; });
afterEach(cleanup);

describe('OMS dashboard', () => {
  const both = oms({
    byCurrency: [money('SYP_NEW', '700.00', '3000.00', '3000.00', 20), money('USD', '45.00', '0.00', '45.00', null)],
    ordersPerDay: [day('2026-12-28', ['SYP_NEW', '0'], ['USD', '12']), day('2026-12-29', ['SYP_NEW', '3000'], ['USD', '45'])],
    recentOrders: [
      { id: 'a', orderNumber: 'OMS-1', status: 'shipped', codAmount: '3000', currency: 'SYP_NEW', createdAt: '2026-12-29T08:00:00Z' },
      { id: 'b', orderNumber: 'OMS-2', status: 'shipped', codAmount: '45.5', currency: 'USD', createdAt: '2026-12-29T08:00:00Z' },
    ],
  });

  it('today: 3,000 lira and $45 are two figures, never 3,045', async () => {
    h.oms.mockResolvedValue(both);
    const { container } = show(<OmsDashboardPage />);
    expect(texts(await screen.findByTestId('oms-kpi-revenue'))).toEqual(['3,000 SYP', '$45.00']);
    expect(texts(screen.getByTestId('oms-kpi-cod-pending'))).toEqual(['700 SYP', '$45.00']);
    expect(texts(screen.getByTestId('oms-kpi-cod-collected'))).toEqual(['3,000 SYP']);
    expect(screen.getByTestId('oms-kpi-revenue')).toHaveTextContent('SYP: ↑ 20% vs yesterday');
    expect(screen.getByText('OMS-1').closest('tr')).toHaveTextContent('3,000 SYP');
    expect(screen.getByText('OMS-2').closest('tr')).toHaveTextContent('$45.50');
    expect(container.textContent).not.toMatch(/3,?045|SYP_NEW/);
  });

  it('the orders being worked on are "Processing", as in the order list', async () => {
    h.oms.mockResolvedValue(both);
    show(<OmsDashboardPage />);
    expect(await screen.findByText('Processing')).toBeInTheDocument();
    expect(screen.queryByText('Pending')).not.toBeInTheDocument();
  });

  it('the chart over the day of the switch draws one currency at a time', async () => {
    h.oms.mockResolvedValue(both);
    show(<OmsDashboardPage />);
    expect(await screen.findByTestId('trend')).toHaveTextContent('2026-12-28:0 2026-12-29:3000');
    fireEvent.click(within(screen.getByTestId('trend-currency')).getByText('USD'));
    expect(screen.getByTestId('trend')).toHaveTextContent('2026-12-28:12 2026-12-29:45');
  });

  it('dollars alone: one figure and no currency choice, as before', async () => {
    h.oms.mockResolvedValue(oms({ byCurrency: [money('USD', '45.00', '0.00', '45.00', -5)], ordersPerDay: [day('2026-12-29', ['USD', '45'])] }));
    show(<OmsDashboardPage />);
    expect(texts(await screen.findByTestId('oms-kpi-revenue'))).toEqual(['$45.00']);
    expect(screen.getByTestId('oms-kpi-revenue')).toHaveTextContent('↓ 5% vs yesterday');
    expect(texts(screen.getByTestId('oms-kpi-cod-collected'))).toEqual(['$0.00']);
    expect(screen.queryByTestId('trend-currency')).toBeNull();
  });

  it('a role without money: no amounts, and the page still opens', async () => {
    h.role = 'oms_readonly';
    h.oms.mockResolvedValue({ ...oms({}), codPendingAmount: undefined, byCurrency: [{ currency: 'SYP_NEW' }, { currency: 'USD' }], ordersPerDay: [{ day: '2026-12-29', count: 1, byCurrency: [{ currency: 'SYP_NEW' }] }] });
    const { container } = show(<OmsDashboardPage />);
    await screen.findByTestId('trend');
    expect(screen.queryByTestId('oms-kpi-revenue')).toBeNull();
    expect(screen.queryByTestId('trend-currency')).toBeNull();
    expect(container.textContent).not.toMatch(/\$|SYP|NaN/);
  });
});

it('the OMS box of the old home page: COD per currency', () => {
  const stats = { totalOrders: 2, openOrders: 0, ordersToday: 0, waitingApproval: 0, processing: 0, outForDelivery: 0, delivered: 0, deliveredToday: 0, returned: 0, cancelled: 0, outForDeliveryFailedAttempt: 0, codPendingAmount: '45.00', codCollectedAmount: '0.00', byCurrency: [money('SYP_NEW', '3000.00', '0.00', '0'), money('USD', '45.00', '0.00', '0')] };
  const { container } = show(<OmsOverviewWidget oms={stats} isArabic={false} />);
  expect(container).toHaveTextContent('COD pending: 3,000 SYP · $45.00');
  expect(container).toHaveTextContent('COD collected: $0.00');
});

describe('home dashboard', () => {
  const counts = { total: 0, byStatus: {} };
  const zero = { count: 0, byCurrency: [] };
  const data = (dollarOrdersOnly: boolean) => ({
    orders: counts, clients: [], inbound: counts, outbound: counts, omsReturns: counts, warehouseReturns: counts,
    delivery: { delivered: 0, returned: 0, successRate: null, returnRate: null },
    money: {
      settlementsEnabled: true, owedToClients: zero, owedByClients: zero, pendingCod: zero, availableCod: zero, codOnOpenSettlements: zero,
      carrierUnpaid: { totals: [{ currency: 'SYP_NEW', amount: '28300', count: 4 }, { currency: 'USD', amount: '12.50', count: 1 }], withoutCost: 0, dollarOrdersOnly },
      exchangeRate: { newSypPerUsd: '140', updatedAt: null },
      profit: { subscription: '0', fulfillment: '1', shipping: '5', codFee: '0', fees: '6', carrierCost: '2.75', profit: '3.25', linesMissingCarrierCost: 0, dollarOrdersOnly }, notBilled: { fees: '0', drafts: 0, dollarOrdersOnly },
    },
  });

  it('the rate card shows the new lira, and what we owe carriers is written in SYP', async () => {
    h.business.mockResolvedValue(data(false));
    const { container } = show(<BusinessDashboardPage />);
    expect(await screen.findByTestId('kpi-exchange-rate')).toHaveTextContent('1 USD = 140 SYP');
    expect([...screen.getByTestId('kpi-owed-to-carriers').querySelectorAll('b.ed-num > span')].map((x) => x.textContent)).toEqual(['28,300 SYP', '$12.50']);
    expect(container.textContent).not.toMatch(/SYP_NEW|USD orders only/);
  });

  it('someone who may not read the dollars of lira orders is told that these figures cover USD orders only', async () => {
    h.role = 'wh_manager';
    h.business.mockResolvedValue(data(true));
    show(<BusinessDashboardPage />);
    for (const id of ['kpi-owed-to-carriers', 'kpi-profit', 'dashboard-profit']) expect(await screen.findByTestId(id)).toHaveTextContent('USD orders only');
  });

  it('average carrier cost is written in SYP', () => {
    const row = { key: 'provider:X', name: 'X', delivered: 1, returned: 0, inProgress: 0, successRate: 100, returnRate: 0, shippingFee: { average: '5', count: 1 }, carrierCost: { averages: [{ currency: 'SYP_NEW', average: '28300', count: 4 }, { currency: 'USD', average: '2.5', count: 1 }], withoutCost: 0 } };
    const { container } = show(<CarrierPerformanceCard data={{ rows: [row], insights: [], minFinished: 5, dollarOrdersOnly: true }} open={() => undefined} />);
    expect(container).toHaveTextContent('28,300 SYP (4)');
    expect(container).toHaveTextContent('Amounts cover USD orders only');
    expect(container.textContent).not.toContain('SYP_NEW');
  });
});

it('the carrier quotes of a batch: both totals at the rate, and without a rate no made-up number', () => {
  const at = (usdToSypRate: number) => ({ usdToSypRate, source: 'manual', timestamp: '' });
  expect(quoteTotals(2, 700, at(140))).toEqual({ usd: 7, syp: 980, newSypPerUsd: 140 });
  expect(quoteTotals(2, 700, at(14000))).toEqual({ usd: 7, syp: 980, newSypPerUsd: 140 });
  expect(quoteTotals(2, 700, at(0))).toEqual({ usd: null, syp: null, newSypPerUsd: null });
  expect(quoteTotals(2, 0, at(0))).toEqual({ usd: 2, syp: null, newSypPerUsd: null });
  expect(quoteTotals(0, 700, at(0))).toEqual({ usd: null, syp: 700, newSypPerUsd: null });
});
