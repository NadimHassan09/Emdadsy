// @vitest-environment jsdom
/** Milestone 9: admin "Eligible items" preview (read only). */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { canAccessPath } from '../../lib/rbac';
import { eligibilityQuery, newestFirst, nextDay, periodProblem, sourceLink } from '../../lib/eligibility';

const preview = vi.fn();
vi.mock('../../api/finance', () => ({ EligibilityApi: { preview: (...a: unknown[]) => preview(...a) } }));
vi.mock('../../api/companies', () => ({
  CompaniesApi: { list: async () => [{ id: 'c1', name: 'Acme' }] },
}));
vi.mock('../../components/finance/FinanceNav', () => ({ FinanceNav: () => null }));

import { EligibleItemsPage } from './EligibleItemsPage';

afterEach(cleanup);

const src = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8');

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <EligibleItemsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Milestone 9 admin eligible items preview', () => {
  it('FIN-0076 the chosen "to" day is included: the API receives the next day as its exclusive end', () => {
    expect(nextDay('2027-01-31')).toBe('2027-02-01');
    expect(eligibilityQuery('c1', '2027-01-01', '2027-01-31')).toEqual({ companyId: 'c1', from: '2027-01-01', to: '2027-02-01' });
    expect(eligibilityQuery('c1', '', '')).toEqual({ companyId: 'c1' });
    expect(periodProblem('2027-02-01', '2027-01-01', false)).toMatch(/end date/);
    expect(periodProblem('2027-01-01', '2027-01-01', false)).toBeNull();
  });

  it('FIN-0184 finance readers (and only they) can open the page, like the backend read level', () => {
    for (const role of ['super_admin', 'wh_manager', 'finance', 'viewer']) {
      expect(canAccessPath(role, '/finance/eligibility')).toBe(true);
    }
    for (const role of ['wh_operator', 'inventory_controller']) {
      expect(canAccessPath(role, '/finance/eligibility')).toBe(false);
    }
  });

  it('FIN-0080 the newest eligible item comes first, so it is on the first page; unknown moments come last', () => {
    const rows = [{ eligibleAt: '2027-01-01T00:00:00Z' }, { eligibleAt: null }, { eligibleAt: '2027-01-03T00:00:00Z' }];
    expect(newestFirst(rows).map((r) => r.eligibleAt)).toEqual(['2027-01-03T00:00:00Z', '2027-01-01T00:00:00Z', null]);
  });

  it('FIN-0079 every row links to its own source order', () => {
    expect(sourceLink('oms', 'x')).toBe('/orders/oms/x');
    expect(sourceLink('outbound', 'x')).toBe('/orders/outbound/x');
    expect(sourceLink('inbound', 'x')).toBe('/orders/inbound/x');
  });

  it('FIN-0080 FIN-0081 FIN-0184 the page lists eligible items with fee and COD, and excluded orders with the reason; it has no action button', async () => {
    preview.mockResolvedValue({
      companyId: 'c1',
      items: [
        {
          kind: 'oms',
          sourceId: 'o1',
          orderNumber: 'OMS-1',
          basis: 'oms_delivered_cod_available',
          eligibleAt: '2027-01-02T10:00:00Z',
          leftWarehouseAt: '2027-01-01T10:00:00Z',
          outboundOrderId: 'ob1',
          status: 'delivered',
          paymentMethod: 'COD',
          shippingFee: '4.00',
          cod: { codRecordId: 'r1', currentAmount: '20.00', currency: 'USD', availableAt: '2027-01-02T10:00:00Z' },
          price: { snapshotId: 's1', fulfillmentFee: '2.00', codFeePercent: '10.00', weightKg: '2.000', units: '2', fixedAt: '2027-01-01T10:00:00Z' },
          flags: [],
        },
        {
          kind: 'outbound',
          sourceId: 'o2',
          orderNumber: 'OUT-2',
          basis: 'outbound_dispatched',
          eligibleAt: '2026-06-01T00:00:00Z',
          leftWarehouseAt: '2026-06-01T00:00:00Z',
          outboundOrderId: null,
          status: 'shipped',
          paymentMethod: null,
          shippingFee: null,
          cod: null,
          price: null,
          flags: ['fee_not_fixed'],
        },
      ],
      totals: { count: 2, byKind: { inbound: 0, outbound: 1, oms: 1 }, fulfillmentFees: '2.00', shippingFees: '4.00', cod: '20.00', withoutPrice: 1 },
      excluded: [
        { kind: 'oms', sourceId: 'o3', orderNumber: 'OMS-3', status: 'cancelled', reason: 'cancelled', reasonText: { en: 'Cancelled: never eligible', ar: 'ملغى' }, updatedAt: '2027-01-03T00:00:00Z' },
      ],
    });
    renderPage();
    expect(screen.getByText('Choose a client to see its eligible items.')).toBeInTheDocument();
    expect(preview).not.toHaveBeenCalled();

    // P-005: the client list is searched by name.
    const client = screen.getByRole('combobox', { name: 'Client' });
    fireEvent.click(client);
    fireEvent.change(client, { target: { value: 'acm' } });
    await waitFor(() => expect(screen.getByRole('option', { name: 'Acme' })).toBeInTheDocument());
    fireEvent.keyDown(client, { key: 'Enter' });

    await waitFor(() => expect(screen.getByText('OMS-1')).toBeInTheDocument());
    expect(preview).toHaveBeenCalledWith({ companyId: 'c1' });
    expect(screen.getByText('Delivered, COD Available')).toBeInTheDocument();
    expect(screen.getByText('20.00 USD (fee 10.00%)')).toBeInTheDocument();
    expect(screen.getByText('No price fixed (left before plan rates)')).toBeInTheDocument();
    expect(screen.getByText('Cancelled: never eligible')).toBeInTheDocument();
    expect(screen.getByTestId('eligibility-totals')).toHaveTextContent('20.00 USD');
    expect(screen.queryAllByRole('button').filter((b) => /settle|create|add|remove/i.test(b.textContent ?? ''))).toHaveLength(0);
  });

  it('FIN-0184 the page and its menu entry are registered', () => {
    expect(src('router.tsx')).toMatch(/path: 'finance\/eligibility', element: <EligibleItemsPage \/>/);
    expect(src('components/finance/FinanceNav.tsx')).toMatch(/to: '\/finance\/eligibility'/);
  });
});
