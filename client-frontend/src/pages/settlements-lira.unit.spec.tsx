// @vitest-environment jsdom
/** D-180: the shop reads one settlement with a part per currency, SYP first; dollars alone look as before. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), arabic: false }));
vi.mock('../services/clientSettlementsService', async (original) => ({
  ...(await original<typeof import('../services/clientSettlementsService')>()),
  fetchClientSettlements: api.list,
  fetchClientSettlement: api.get,
}));
vi.mock('../lib/client-ui-language', async (original) => ({ ...(await original<typeof import('../lib/client-ui-language')>()), isClientArabic: () => api.arabic }));

import { ClientSettlementDetailPage, ClientSettlementsPage } from './SettlementsPages';

const statement = (cod: string, charges: string, net: string) => ({
  audience: 'client',
  summary: { codCollected: cod, charges, adjustments: '0', net, whoOwes: 'emdad_owes_client' },
  overview: { lineCount: 1, byTable: [{ key: 'oms', count: 1, net }], net },
  cod: { rows: [{ id: 'a', description: 'Order 1', codAmount: cod, codFee: '0' }], total: cod, codFeeTotal: '0' },
  fees: { fulfillment: '0', shipping: charges, codFee: '0', subscription: '0', total: charges },
  tables: [{ key: 'oms', columns: ['recipient', 'codAmount', 'shippingFee', 'orderStatus', 'net'], net, rows: [{ id: 'a', description: 'Order 1', recipient: 'Buyer', codAmount: cod, shippingFee: charges, orderStatus: 'delivered', net, reason: null }] }],
  reconciles: true,
});
const part = (currency: 'SYP' | 'USD', cod: string, charges: string, net: string, over = {}) => ({
  currency, codTotal: cod, chargesTotal: charges, adjustmentsTotal: '0', net, whoOwes: 'emdad_owes_client', paid: false, paymentReference: null, statement: statement(cod, charges, net), ...over,
});
const base = { id: 's1', number: 'STL-1', status: 'issued', periodFrom: null, periodTo: null, issuedAt: null, settledAt: null, cancelledAt: null, cancelReason: null, paymentReference: null, events: [], lines: [] };
const syp = part('SYP', '3000', '520', '2480');
const usd = part('USD', '90.00', '4.40', '85.60');
const lira = (...parts: unknown[]) => ({ ...base, codTotal: null, chargesTotal: null, adjustmentsTotal: null, net: null, whoOwes: null, statement: null, parts });
const dollars = { ...base, id: 's2', number: 'STL-2', codTotal: '90.00', chargesTotal: '4.40', adjustmentsTotal: '0.00', net: '85.60', whoOwes: 'emdad_owes_client', statement: usd.statement, parts: [usd] };

const mount = (path: string) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/settlements" element={<ClientSettlementsPage />} />
          <Route path="/settlements/:id" element={<ClientSettlementDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
beforeEach(() => void (api.arabic = false));
afterEach(cleanup);

describe('the list', () => {
  it('one settlement is one row with its two totals, SYP first; next to it dollars say that they are dollars', async () => {
    api.list.mockResolvedValue([lira(syp, usd), dollars]);
    mount('/settlements');
    const nets = await screen.findAllByTestId('client-settlement-row-net');
    expect(nets.map((n) => n.textContent)).toEqual(['2,480 SYP$85.60', '$85.60']);
  });

  it('dollars alone: as before', async () => {
    api.list.mockResolvedValue([dollars]);
    mount('/settlements');
    expect((await screen.findByTestId('client-settlement-row-net')).textContent).toBe('85.60');
  });
});

describe('one settlement', () => {
  it('a block per currency, SYP first, each with its own result and tables, and no sum of the two', async () => {
    api.get.mockResolvedValue(lira(syp, usd));
    mount('/settlements/s1');
    const [first, second] = [await screen.findByTestId('client-settlement-part-SYP'), screen.getByTestId('client-settlement-part-USD')];
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(first).getByTestId('client-settlement-owes')).toHaveTextContent('Emdad owes you 2,480 SYP');
    expect(within(first).getByTestId('client-statement-overview-net')).toHaveTextContent('2,480 SYP');
    expect(within(first).getByTestId('client-statement-table-oms')).toHaveTextContent('3,000 SYP');
    expect(first.textContent).not.toMatch(/\$|USD|SYP_NEW/);
    expect(within(second).getByTestId('client-settlement-owes')).toHaveTextContent('Emdad owes you $85.60');
    expect(within(second).getByTestId('client-statement-table-oms')).toHaveTextContent('$90.00');
  });

  it('the SYP is paid, the dollars are open: each says so for itself', async () => {
    api.get.mockResolvedValue(lira({ ...syp, paid: true, paymentReference: 'R-1' }, usd));
    mount('/settlements/s1');
    const paid = await screen.findByTestId('client-settlement-part-SYP');
    expect(paid).toHaveTextContent(/Paid.*R-1/);
    // Nothing is owed any more: the same words as in the message.
    expect(within(paid).getByTestId('client-settlement-owes')).toHaveTextContent('Emdad paid you 2,480 SYP');
    expect(screen.getByTestId('client-settlement-part-USD')).toHaveTextContent('Not paid yet');
    expect(screen.getByTestId('client-settlement-part-USD')).not.toHaveTextContent('R-1');
  });

  it('SYP alone, in Arabic', async () => {
    api.arabic = true;
    api.get.mockResolvedValue(lira(syp));
    mount('/settlements/s1');
    expect(await screen.findByTestId('client-settlement-owes')).toHaveTextContent('إمداد تدين لك بـ \u20662,480 SYP\u2069');
    expect(document.body.textContent).not.toMatch(/\$|USD|دولار|SYP_NEW/);
  });

  it('dollars alone: one block, the amounts as before', async () => {
    api.get.mockResolvedValue(dollars);
    mount('/settlements/s2');
    expect(await screen.findByTestId('client-settlement-owes')).toHaveTextContent('Emdad owes you $85.60');
    expect(screen.getByTestId('client-statement-overview-net').textContent).toBe('85.60');
    expect(screen.queryByTestId('client-settlement-part-USD')).toBeNull();
  });
});
