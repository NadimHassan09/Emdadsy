// @vitest-environment jsdom
/**
 * Client report (2027-01-01): inbound order INB-2026-00170 could not be found. It was received in the second
 * warehouse, and these pages silently showed the main warehouse only. They must show every warehouse until the
 * person picks one, and the pick must be visible on the page.
 */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('../api/client', () => ({
  api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  companyHeaders: () => undefined,
}));
vi.mock('../auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u-1', role: 'super_admin', fullName: 'Admin' }, isAuthenticated: true }),
}));
vi.mock('../components/ToastProvider', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}));
vi.mock('../components/SectionSubNavCard', () => ({ SectionSubNavCard: () => null }));
// The camera scanner loads a WebAssembly file, which has no place in this test.
vi.mock('../components/BarcodeScanModal', () => ({ BarcodeScanModal: () => null }));

import { InboundListPage } from './InboundListPage';
import { InventoryLedgerEntryPage } from './InventoryLedgerEntryPage';
import { InventoryLedgerPage } from './InventoryLedgerPage';
import { InventoryProductDetailPage } from './InventoryProductDetailPage';
import { OutboundListPage } from './OutboundListPage';

const MAIN = { id: 'w-main', code: 'WH-001', name: 'Main warehouse', city: 'City A', status: 'active', locationCount: 10 };
const SECOND = { id: 'w-second', code: 'WH-002', name: 'Second warehouse', city: 'City B', status: 'active', locationCount: 3 };

const product = { id: 'p-1', sku: 'SKU-1', name: 'Notebook', uom: 'piece', barcode: null, company: { id: 'c-1', name: 'Acme' } };
const stockRow = (id: string, w: typeof MAIN, location: string) => ({
  id, companyId: 'c-1', productId: 'p-1', locationId: `loc-${id}`, warehouseId: w.id, lotId: null, quantityOnHand: '2',
  quantityReserved: '0', quantityAvailable: '2', status: 'available', lastMovementAt: null, lot: null,
  product, warehouse: w, location: { id: `loc-${id}`, name: location, fullPath: location, barcode: 'b' },
});

const empty = { items: [], total: 0, limit: 50, offset: 0, statusCounts: {} };
function answer(url: string): unknown {
  if (url === '/warehouses') return [MAIN, SECOND];
  if (url === '/companies') return [];
  if (url === '/products/p-1') return product;
  if (url === '/inventory/stock/balance-history') return { points: [] };
  if (url === '/inventory/stock')
    return {
      ...empty, total: 2, items: [stockRow('s-1', MAIN, 'Returns'), stockRow('s-2', SECOND, 'Shelf A')],
      totals: { quantityOnHand: '4', quantityReserved: '0', quantityAvailable: '4' },
    };
  if (url === '/inventory/ledger/entry') return { lines: [] };
  if (url.includes('export')) return [];
  return empty;
}

/** What was asked of the server for this address, oldest first. */
const asked = (url: string) =>
  get.mock.calls.filter(([u]) => u === url).map(([, cfg]) => (cfg as { params?: Record<string, unknown> })?.params ?? {});

function open(path: string, route: string, page: ReactElement) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={page} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.setItem('wms-ui-language', 'EN');
  get.mockImplementation(async (url: string) => ({ data: answer(url) }));
});
afterEach(() => {
  cleanup();
  get.mockReset();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

const lists: Array<[string, string, string, () => ReactElement]> = [
  ['Inbound orders', '/orders/inbound', '/inbound-orders', () => <InboundListPage />],
  ['Outbound orders', '/orders/outbound', '/outbound-orders', () => <OutboundListPage />],
  ['Inventory ledger', '/inventory/ledger', '/inventory/ledger', () => <InventoryLedgerPage />],
  ['Product movements', '/inventory/product/p-1?tab=stock-movement', '/inventory/ledger', () => <InventoryProductDetailPage />],
];

describe.each(lists)('%s: every warehouse', (_name, path, url, page) => {
  const route = path.startsWith('/inventory/product') ? '/inventory/product/:productId' : path;

  it('asks for all warehouses at first, and the filter says so', async () => {
    open(path, route, page());
    const filter = await screen.findByRole('combobox', { name: 'Warehouse' });
    expect(filter).toHaveDisplayValue('All warehouses');
    await waitFor(() => expect(asked(url).length).toBeGreaterThan(0));
    for (const params of asked(url)) expect(params.warehouseId).toBeUndefined();
  });

  it('a chosen warehouse is sent to the server and shown as a tag that removes it', async () => {
    open(path, route, page());
    await screen.findByRole('option', { name: 'Second warehouse — City B' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Warehouse' }), { target: { value: SECOND.id } });
    await waitFor(() => expect(asked(url).at(-1)?.warehouseId).toBe(SECOND.id), { timeout: 3000 });
    fireEvent.click(await screen.findByRole('button', { name: /remove warehouse filter/i }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Warehouse' })).toHaveDisplayValue('All warehouses'));
    await waitFor(() => expect(screen.queryByRole('button', { name: /remove warehouse filter/i })).not.toBeInTheDocument(), { timeout: 3000 });
  });
});

describe('product page', () => {
  it('counts the stock of every warehouse and says which warehouse each place is in', async () => {
    open('/inventory/product/p-1?tab=locations', '/inventory/product/:productId', <InventoryProductDetailPage />);
    expect(await screen.findByText('Main warehouse')).toBeInTheDocument();
    expect(screen.getByText('Second warehouse')).toBeInTheDocument();
    for (const params of asked('/inventory/stock')) expect(params.warehouseId).toBeUndefined();
  });
});

describe('movement page', () => {
  it('opens a movement of any warehouse, with the quantity that moved', async () => {
    open('/inventory/ledger/line/l-1/2026-12-28T12:23:49.000Z', '/inventory/ledger/line/:ledgerId/:createdAt', <InventoryLedgerEntryPage />);
    await waitFor(() => expect(asked('/inventory/ledger/entry')).toHaveLength(1));
    // With a warehouse, the server answers a receipt with what is left today instead of what came in.
    expect(asked('/inventory/ledger/entry')[0]?.warehouseId).toBeUndefined();
  });
});
