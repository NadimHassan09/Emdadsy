// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SettlementsApi } from '../../api/settlements';
import { navItemsForRole } from '../../lib/rbac';

vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: 'super_admin' } }) }));

import { LegacyMoneyRoute } from './LegacyFinance';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = (on: boolean) => {
  vi.spyOn(SettlementsApi, 'features').mockResolvedValue({ settlementsEnabled: on });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/billing/invoices']}>
        <Routes>
          <Route path="/billing/invoices" element={<LegacyMoneyRoute><p>old invoices</p></LegacyMoneyRoute>} />
          <Route path="/finance/settlements" element={<p>settlements page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe('Milestone 13 old money system hidden', () => {
  it('FIN-0130 with the switch off the old page opens as before', async () => {
    open(false);
    expect(await screen.findByText('old invoices')).toBeInTheDocument();
  });

  it('FIN-0130 FIN-0175 with the switch on a direct URL goes to Settlements and the old page never renders', async () => {
    open(true);
    expect(await screen.findByText('settlements page')).toBeInTheDocument();
    expect(screen.queryByText('old invoices')).toBeNull();
  });

  it('FIN-0130 with the switch on the old Finance menu entry is gone; carrier costs and settlements stay', () => {
    const on = navItemsForRole('super_admin', { settlementsEnabled: true }).map((i) => i.to);
    expect(on).not.toContain('/finance/overview');
    expect(on).toEqual(expect.arrayContaining(['/finance/carrier-costs', '/finance/settlements', '/billing/plans']));
    const off = navItemsForRole('super_admin', {}).map((i) => i.to);
    expect(off).toContain('/finance/overview');
    expect(off).not.toContain('/finance/carrier-costs');
  });
});
