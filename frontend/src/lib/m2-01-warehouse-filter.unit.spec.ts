/**
 * M2-01 — warehouse filter on the admin Inventory page.
 * Client: "إضافة فلتر في صفحة المخزون لاختيار المستودع، والإبقاء على خيار الكل".
 * The list of warehouses comes from the system (owner: cities are data, never hard-coded).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import type { Warehouse } from '../api/warehouses';
import {
  INVENTORY_FILTER_DEFAULTS,
  buildInventoryStockParams,
  effectiveInventoryWarehouseId,
  inventoryWarehouseListState,
  inventoryWarehouseOptions,
} from './inventory-warehouse-filter';

const srcDir = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const inventoryPage = () => read('../pages/InventoryPage.tsx');

function wh(over: Partial<Warehouse> & { id: string }): Warehouse {
  return {
    name: `Warehouse ${over.id}`,
    code: `WH-${over.id}`,
    city: null,
    status: 'active',
    locationCount: 3,
    ...over,
  } as Warehouse;
}

const aleppo = wh({ id: 'w-aleppo', name: 'Main warehouse', city: 'Aleppo', locationCount: 10 });
const emptyTest = wh({ id: 'w-empty', name: 'new', city: 'someone', locationCount: 0 });
const closed = wh({ id: 'w-closed', name: 'Old', city: 'Homs', status: 'inactive', locationCount: 4 });
const damascus = wh({ id: 'w-dam', name: 'Second warehouse', city: 'Damascus', locationCount: 1 });

const ALL = 'All';

describe('M2-01 A — warehouse dropdown options', () => {
  it('A1: "All" first, then every active warehouse with locations; label is name + city', () => {
    const opts = inventoryWarehouseOptions([aleppo, damascus], ALL);
    expect(opts[0]).toEqual({ value: '', label: ALL });
    expect(opts.map((o) => o.value)).toEqual(['', 'w-aleppo', 'w-dam']);
    expect(opts[1].label).toContain('Main warehouse');
    expect(opts[1].label).toContain('Aleppo');
    expect(opts[2].label).toContain('Damascus');
  });

  it('A1: a warehouse without a city shows its name only', () => {
    const noCity = wh({ id: 'w-x', name: 'North store', city: null });
    const blankCity = wh({ id: 'w-y', name: 'South store', city: '   ' });
    const opts = inventoryWarehouseOptions([noCity, blankCity], ALL);
    expect(opts[1].label).toBe('North store');
    expect(opts[2].label).toBe('South store');
  });

  it('A2: the empty test warehouse (no locations) and inactive warehouses are not offered', () => {
    const opts = inventoryWarehouseOptions([aleppo, emptyTest, closed], ALL);
    expect(opts.map((o) => o.value)).toEqual(['', 'w-aleppo']);
    expect(opts.map((o) => o.label).join(' ')).not.toContain('someone');
  });

  it('A3: a new warehouse appears as soon as it has a location, with no code change', () => {
    const before = wh({ id: 'w-new', name: 'Damascus hub', city: 'Damascus', locationCount: 0 });
    expect(inventoryWarehouseOptions([aleppo, before], ALL).map((o) => o.value)).toEqual(['', 'w-aleppo']);
    const after = { ...before, locationCount: 1 };
    expect(inventoryWarehouseOptions([aleppo, after], ALL).map((o) => o.value)).toEqual([
      '',
      'w-aleppo',
      'w-new',
    ]);
  });

  it('A1: no warehouse names, ids or cities are written into the code', () => {
    const lib = read('./inventory-warehouse-filter.ts');
    const page = inventoryPage();
    for (const src of [lib, page]) {
      expect(src).not.toMatch(/WH-001|Aleppo|Damascus|حلب|دمشق/);
    }
  });

  it('works while the list is still missing', () => {
    expect(inventoryWarehouseOptions(undefined, ALL)).toEqual([{ value: '', label: ALL }]);
  });

  it('A5: the page labels the "All" option "الكل" in Arabic', () => {
    expect(inventoryPage()).toMatch(/t\(\s*'All'\s*,\s*'الكل'\s*\)/);
  });
});

describe('M2-01 B — what the page sends', () => {
  const applied = { ...INVENTORY_FILTER_DEFAULTS };

  it('starts on "All" (no warehouse chosen)', () => {
    expect(INVENTORY_FILTER_DEFAULTS.warehouseId).toBe('');
  });

  it('B1: a chosen warehouse is sent as warehouseId', () => {
    expect(buildInventoryStockParams(applied, 'w-aleppo')).toEqual({ includeZero: true, warehouseId: 'w-aleppo' });
  });

  it('B2: "All" sends no warehouseId at all (not "", not "all", not null)', () => {
    const params = buildInventoryStockParams(applied, '');
    expect('warehouseId' in params).toBe(false);
    expect(params).toEqual({ includeZero: true });
  });

  it('B3: the warehouse is combined with the client and the search', () => {
    const params = buildInventoryStockParams(
      { ...applied, companyId: ' c-1 ', searchCategory: 'sku', searchQuery: ' SKU-9 ' },
      'w-dam',
    );
    expect(params).toEqual({ includeZero: true, warehouseId: 'w-dam', companyId: 'c-1', sku: 'SKU-9' });
  });

  it('B3: every search category still maps to its own parameter', () => {
    const p = (searchCategory: typeof applied.searchCategory) =>
      buildInventoryStockParams({ ...applied, searchCategory, searchQuery: 'q' }, '');
    expect(p('name')).toEqual({ includeZero: true, productName: 'q' });
    expect(p('sku')).toEqual({ includeZero: true, sku: 'q' });
    expect(p('barcode')).toEqual({ includeZero: true, productBarcode: 'q' });
    expect(p('lotNumber')).toEqual({ includeZero: true, lotNumber: 'q' });
    expect(p('inboundOrderNumber')).toEqual({ includeZero: true, inboundOrderNumber: 'q' });
  });

  it('B5: a remembered warehouse that is no longer offered falls back to "All"', () => {
    expect(effectiveInventoryWarehouseId('w-aleppo', [aleppo])).toBe('w-aleppo');
    expect(effectiveInventoryWarehouseId('w-closed', [aleppo, closed])).toBe('');
    expect(effectiveInventoryWarehouseId('w-empty', [aleppo, emptyTest])).toBe('');
    expect(effectiveInventoryWarehouseId('w-deleted', [aleppo])).toBe('');
    expect(effectiveInventoryWarehouseId('', [aleppo])).toBe('');
  });

  it('B5/B6: while the list is unknown, a remembered id is never sent', () => {
    expect(effectiveInventoryWarehouseId('w-aleppo', undefined)).toBe('');
  });

  it('B6: no stock request until the warehouse list has answered', () => {
    expect(inventoryWarehouseListState({ isLoading: true, isError: false, data: undefined })).toEqual({
      ready: false,
      failed: false,
      noWarehouses: false,
    });
  });

  it('B6: if the warehouse list fails, the page still works on "All" and says so', () => {
    expect(inventoryWarehouseListState({ isLoading: false, isError: true, data: undefined })).toEqual({
      ready: true,
      failed: true,
      noWarehouses: false,
    });
  });

  it('D3: "Warehouse not configured" only when no warehouse exists', () => {
    expect(inventoryWarehouseListState({ isLoading: false, isError: false, data: [] }).noWarehouses).toBe(true);
    expect(
      inventoryWarehouseListState({ isLoading: false, isError: false, data: [emptyTest] }).noWarehouses,
    ).toBe(false);
    expect(
      inventoryWarehouseListState({ isLoading: false, isError: false, data: [aleppo] }),
    ).toEqual({ ready: true, failed: false, noWarehouses: false });
  });

  describe('the Inventory page', () => {
    it('B1/C3: the list and both exports use the same parameters, including the warehouse', () => {
      const page = inventoryPage();
      expect(page).toMatch(/summaryParams\s*=\s*useMemo\(\s*\(\)\s*=>\s*buildInventoryStockParams\(/);
      expect(page).toMatch(/stockByProductSummary\(\{\s*\.\.\.summaryParams/);
      expect(page).toMatch(/exportStockByProduct\(\{\s*\.\.\.summaryParams/);
      expect(page).toContain('effectiveInventoryWarehouseId(');
    });

    it('B4/B7: the warehouse lives in the page filters (first page on change, kept on reload, Reset → All)', () => {
      const page = inventoryPage();
      expect(page).toMatch(/useFilters\(\s*INVENTORY_FILTER_DEFAULTS\s*\)/);
      expect(page).toMatch(/filterKey:\s*summaryParams/);
      expect(page).toContain('inventoryWarehouseOptions(');
      expect(page).toMatch(/t\(\s*'Warehouse'\s*,\s*'المستودع'\s*\)/);
    });

    it('B6: stock requests and exports wait for the warehouse list, not for a default warehouse', () => {
      const page = inventoryPage();
      expect(page).not.toContain('useDefaultWarehouseId');
      expect(page).not.toContain('warehouseIdForced');
      expect(page).toContain('inventoryWarehouseListState(');
    });

    it('D2: clicking a row still opens the product page', () => {
      expect(inventoryPage()).toContain('navigate(`/inventory/product/${r.productId}`)');
    });
  });
});

describe('M2-01 D — no regressions elsewhere', () => {
  it('D1: every other page still uses the default warehouse as before', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name) && !name.endsWith('.spec.ts')) {
          if (readFileSync(full, 'utf8').includes('useDefaultWarehouseId')) {
            files.push(relative(srcDir, full).replace(/\\/g, '/'));
          }
        }
      }
    };
    walk(srcDir);
    expect(files.sort()).toEqual(
      [
        // D-151: the creation pages' forms moved here (shared with the edit windows).
        'components/orders/InboundOrderForm.tsx',
        'components/orders/OutboundOrderForm.tsx',
        'components/reports/ReportWorkspace.tsx',
        'components/users/WorkerProfilePanel.tsx',
        'hooks/useDefaultWarehouse.ts',
        'pages/AdjustmentDetailPage.tsx',
        'pages/AdjustmentsPage.tsx',
        'pages/DashboardOverviewPage.tsx',
        'pages/InboundListPage.tsx',
        'pages/InternalTransferPage.tsx',
        'pages/InventoryLedgerEntryPage.tsx',
        'pages/InventoryLedgerPage.tsx',
        'pages/InventoryLedgerReferencePage.tsx',
        'pages/InventoryProductDetailPage.tsx',
        'pages/OutboundListPage.tsx',
        'pages/QuickDirectedOutboundPage.tsx',
        'pages/TaskExecutionView.tsx',
        'pages/UsersPage.tsx',
        'pages/cycle-count/CycleCountListPage.tsx',
        'pages/cycle-count/CycleCountMyTasksPage.tsx',
        'pages/oms/OmsReturnPlanEditPage.tsx',
        'pages/reports/ReportsLayout.tsx',
        'pages/returns/ReturnsListPage.tsx',
        'workflow/WorkflowUxContext.tsx',
      ].sort(),
    );
  });

  it('D1: the default-warehouse rule itself is unchanged', () => {
    const hook = read('../hooks/useDefaultWarehouse.ts');
    expect(hook).toContain("list.find((w) => w.code === 'WH-001')?.id");
    expect(hook).toContain("list.find((w) => w.status === 'active')?.id");
  });
});
