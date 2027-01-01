// @vitest-environment jsdom
/**
 * Client report (2027-01-01): a "Return" movement showed an internal code as its reference, and the link
 * opened the warehouse returns page ("Return order not found") although the return is an online-order one.
 */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LedgerRow } from '../api/inventory';
import { buildInventoryStockParams, INVENTORY_FILTER_DEFAULTS } from '../lib/inventory-warehouse-filter';
import { ledgerOrderLabel, ledgerReferenceAdminPath } from '../lib/ledger-display';

const ledgerEntry = vi.fn();
vi.mock('../api/inventory', () => ({ InventoryApi: { ledgerEntry: (...a: unknown[]) => ledgerEntry(...a) } }));
vi.mock('../api/warehouses', () => ({
  WarehousesApi: { list: async () => [{ id: 'wh-1', code: 'WH-001', name: 'Main', status: 'active', locationCount: 1 }] },
}));

import { InventoryLedgerEntryPage } from './InventoryLedgerEntryPage';

const ID = 'd09e0314-d2c9-4b68-adb8-1d33d8016ded';
const fromOms = { source: 'oms' as const, number: 'OR-2026-06765', omsOrderId: 'oms-1', omsOrderNumber: 'OMS-2026-11646' };
const fromWarehouse = { source: 'warehouse' as const, number: 'RTN-2026-00012', omsOrderId: null, omsOrderNumber: null };

const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({
  id: 'l-1', productId: 'p-1', companyId: 'c-1', company: { id: 'c-1', name: 'Acme' }, lotId: null,
  fromLocationId: null, toLocationId: 'loc-1', locationId: 'loc-1', locationLabel: 'Returns',
  movementType: 'return_receive', quantity: '1', quantityChange: '1', quantityBefore: null, quantityAfter: null,
  referenceType: 'return_order', referenceId: ID, createdAt: '2026-12-30T07:51:13.173Z', notes: null,
  product: { id: 'p-1', sku: '100ESC', name: 'Notebook' }, lot: null, operator: { id: 'u-1', fullName: 'Worker' },
  returnReference: fromOms, ...over,
});

async function openMovement(r: LedgerRow) {
  ledgerEntry.mockResolvedValue({ lines: [r] });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/inventory/ledger/line/${r.id}/${encodeURIComponent(r.createdAt)}`]}>
        <Routes>
          <Route path="/inventory/ledger/line/:ledgerId/:createdAt" element={<InventoryLedgerEntryPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText('100ESC');
}

beforeEach(() => window.localStorage.setItem('wms-ui-language', 'EN'));
afterEach(() => { cleanup(); window.localStorage.clear(); });

describe('return movement reference', () => {
  it('opens the page of the right kind of return', () => {
    expect(ledgerReferenceAdminPath('return_order', ID, null, fromOms)).toBe(`/oms/returns/${ID}`);
    expect(ledgerReferenceAdminPath('return_order', ID, null, fromWarehouse)).toBe(`/returns/${ID}`);
    expect(ledgerReferenceAdminPath('return_order', ID)).toBe(`/returns/${ID}`);
  });

  it('the movements table shows the order of a return, then its return number, never a code when there is a number', () => {
    expect(ledgerOrderLabel(row())).toBe('OMS-2026-11646');
    expect(ledgerOrderLabel(row({ returnReference: fromWarehouse }))).toBe('RTN-2026-00012');
    expect(ledgerOrderLabel(row({ referenceType: 'outbound_order', omsOrderNumber: 'OMS-9', returnReference: null }))).toBe('OMS-9');
    expect(ledgerOrderLabel(row({ returnReference: null }))).toBe('d09e0314…');
  });

  it('the movement page shows the return number and the order number, both as links', async () => {
    await openMovement(row());
    expect(await screen.findByRole('link', { name: 'OR-2026-06765' })).toHaveAttribute('href', `/oms/returns/${ID}`);
    expect(screen.getByRole('link', { name: 'OMS-2026-11646' })).toHaveAttribute('href', '/orders/oms/oms-1');
    expect(screen.getByText('Return #')).toBeInTheDocument();
    expect(screen.queryByText(ID)).not.toBeInTheDocument();
  });

  it('a warehouse return shows its own number and has no order line', async () => {
    await openMovement(row({ returnReference: fromWarehouse }));
    expect(await screen.findByRole('link', { name: 'RTN-2026-00012' })).toHaveAttribute('href', `/returns/${ID}`);
    expect(screen.queryByText('Order #')).not.toBeInTheDocument();
  });

  it('in Arabic the movement type is Arabic too', async () => {
    window.localStorage.setItem('wms-ui-language', 'AR');
    await openMovement(row());
    expect(screen.getAllByText('مرتجع')).toHaveLength(2);
    expect(screen.queryByText('Return')).not.toBeInTheDocument();
    expect(screen.getByText('رقم المرتجع')).toBeInTheDocument();
    expect(screen.getByText('رقم الطلب')).toBeInTheDocument();
  });
});

describe('sold-out products stay on the Stock page', () => {
  it('the list, the cards and both exports ask for products with zero stock', () => {
    expect(buildInventoryStockParams(INVENTORY_FILTER_DEFAULTS, '').includeZero).toBe(true);
    expect(buildInventoryStockParams(INVENTORY_FILTER_DEFAULTS, 'w-1', 'out_of_stock')).toEqual({
      includeZero: true, stockLevel: 'out_of_stock', warehouseId: 'w-1',
    });
  });
});
