// @vitest-environment jsdom
/** D-165 (task A7): the shop's COD page with lira and dollars. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CodReportsPage } from '../pages/CodReportsPage';
import { apiClient } from '../services/apiClient';

(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const item = (id: string, codAmount: string, currency: string) => ({
  id, orderNumber: `OMS-${id}`, status: 'delivered', recipientName: 'Sami', codAmount, currency, codStatus: 'pending', codCollectedAt: null, codRemittedAt: null,
  createdAt: '2026-12-28T00:00:00Z', deliveredAt: null,
});
function open(totals: object[], ar = false) {
  window.localStorage.setItem('client-ui-language', ar ? 'AR' : 'EN');
  document.documentElement.dir = ar ? 'rtl' : 'ltr';
  vi.spyOn(apiClient, 'get').mockResolvedValue({
    data: { items: [item('L', '3000', 'SYP'), item('D', '45.5', 'USD')], total: 2, limit: 50, offset: 0, summary: { orderCount: 2, totalCodAmount: '45.5', totals, statusCounts: { all: 2, pending: 2 } } },
  } as never);
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CodReportsPage /></QueryClientProvider>
    </MemoryRouter>,
  );
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.localStorage.clear(); document.documentElement.dir = 'ltr'; });

describe("(A7) the shop's COD page", () => {
  it.each([[false, '3,000 SYP'], [true, '\u20663,000 SYP\u2069']])('two totals, each with its currency (Arabic: %s)', async (ar, lira) => {
    open([{ currency: 'USD', amount: '45.50' }, { currency: 'SYP', amount: '3000' }], ar);
    const total = await screen.findByTestId('cod-total');
    expect(await screen.findAllByText(lira)).toHaveLength(2); // the total and the row
    expect(total).toHaveTextContent('$45.50');
    expect(total).toHaveTextContent(lira);
    expect(document.body.textContent).not.toMatch(/3,?045|SYP_NEW/);
  });
  it('nothing collected yet: 0', async () => {
    open([]);
    expect(await screen.findByTestId('cod-total')).toHaveTextContent(/^(0|—)$/);
  });
});
