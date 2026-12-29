// @vitest-environment jsdom
/** D-179 (task B9): the money cards of the home dashboard read the finance figures: a line per currency. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

const business = vi.hoisted(() => vi.fn());
vi.mock('../api/business-dashboard', () => ({ BusinessDashboardApi: new Proxy({}, { get: () => business }) }));
vi.mock('../api/companies', () => ({ CompaniesApi: { list: vi.fn(async () => []) } }));
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'super_admin' } }) }));
vi.mock('../components/dashboard/CarrierPerformanceCard', () => ({ CarrierPerformanceCard: () => null }));
vi.mock('../components/dashboard/ShippingFeeCalculator', () => ({ ShippingFeeCalculator: () => null }));

import { BusinessDashboardPage } from './BusinessDashboardPage';

const figure = (count: number, ...amounts: Array<[string, string]>) => ({ count, byCurrency: amounts.map(([currency, amount]) => ({ currency, amount, count })) });
const counts = { total: 0, byStatus: {} };

afterEach(cleanup);

it('a line per currency on every card, and dollars alone as before', async () => {
  business.mockResolvedValue({
    orders: counts, clients: [], inbound: counts, outbound: counts, omsReturns: counts, warehouseReturns: counts,
    delivery: { delivered: 0, returned: 0, successRate: null, returnRate: null },
    money: {
      settlementsEnabled: true, carrierUnpaid: { totals: [], withoutCost: 0 }, exchangeRate: null,
      owedToClients: figure(1, ['SYP_NEW', '2480'], ['USD', '85.00']), owedByClients: figure(1, ['USD', '1234.5']), pendingCod: figure(1, ['SYP_NEW', '700']),
      availableCod: figure(2, ['USD', '5.00'], ['SYP', '7000.00']), codOnOpenSettlements: figure(2, ['SYP_NEW', '3000'], ['USD', '45.50']),
      profit: { subscription: '0', fulfillment: '0', shipping: '0', codFee: '0', fees: '0', carrierCost: '0', profit: '0', linesMissingCarrierCost: 0 }, notBilled: { fees: '0', drafts: 0 },
    },
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><BusinessDashboardPage /></MemoryRouter></QueryClientProvider>);
  const amounts = async (card: string) => [...(await screen.findByTestId(card)).querySelectorAll('b.ed-num > span')].map((x) => x.textContent);
  expect(await amounts('kpi-owed-to-clients')).toEqual(['2,480 SYP', '$85.00']);
  expect(await amounts('kpi-owed-by-clients')).toEqual(['$1,234.50']);
  expect(await amounts('kpi-cod-pending')).toEqual(['700 SYP']);
  expect(await amounts('kpi-cod-available')).toEqual(['$5.00', '7,000 SYP (saved before the change)']);
  expect(screen.getByTestId('kpi-cod-available')).toHaveTextContent('On open settlements: 3,000 SYP · $45.50');
});
