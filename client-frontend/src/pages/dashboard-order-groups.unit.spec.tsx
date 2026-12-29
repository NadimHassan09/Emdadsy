// @vitest-environment jsdom
/** Owner 2026-12-30: the orders EMDAD is working on are "Processing" on the shop's dashboard, as in the order list. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', role: 'client_admin', fullName: 'Shop' } }) }));

import { apiClient } from '../services/apiClient';
import { DashboardPage } from './DashboardPage';

(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const EMPTY = { items: [], total: 0, limit: 50, offset: 0, statusCounts: {}, byStatus: {}, counts: {}, summary: { orderCount: 0, totalCodAmount: '0', totals: [] } };

afterEach(() => { cleanup(); vi.restoreAllMocks(); window.localStorage.clear(); document.documentElement.dir = 'ltr'; });

it.each([
  [false, 'Processing', 'Pending'],
  [true, 'قيد المعالجة', 'قيد الانتظار'],
])('the group is named the same in the summary and beside the chart (Arabic %s)', async (ar, name, before) => {
  window.localStorage.setItem('client-ui-language', ar ? 'AR' : 'EN');
  document.documentElement.dir = ar ? 'rtl' : 'ltr';
  const byStatus = { waiting_for_confirmation: 14, processing: 7, ready_to_ship: 3 };
  vi.spyOn(apiClient, 'get').mockImplementation((async (url: string) => ({
    data: /status-summary/.test(url) ? { total: 24, byStatus, storeChannels: [] } : EMPTY,
  })) as never);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><DashboardPage /></MemoryRouter>
    </QueryClientProvider>,
  );
  // The summary and the chart load on their own.
  await waitFor(() => expect(screen.getAllByText(name)).toHaveLength(2));
  for (const n of screen.getAllByText(name)) expect(n.parentElement).toHaveTextContent('10');
  expect(screen.queryByText(before)).not.toBeInTheDocument();
});
