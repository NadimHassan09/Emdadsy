// @vitest-environment jsdom
/**
 * Owner list of 2026-12-07 (admin): exports follow the page (ticked rows on COD and returns; the
 * group-by levels on OMS orders) and the OMS orders group-by nests (client → city → …).
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { DataTable } from '../components/DataTable';
import { EXPORT_MAX_SELECTED, exportCaption, withExportSelection } from './export-selection';
import { groupByParam, groupDropdownCount, groupLevelOptions, setGroupLevel } from './oms-group-levels';

afterEach(cleanup);
const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

describe('exports take the ticked rows', () => {
  it('nothing ticked: the filters only; ticked: the ids too', () => {
    expect(withExportSelection({ status: 'available' }, new Set())).toEqual({ status: 'available' });
    expect(withExportSelection({ status: 'available' }, new Set(['a', 'b']))).toEqual({ status: 'available', ids: ['a', 'b'] });
  });

  it('more than the server takes is refused with a clear message', () => {
    const many = new Set(Array.from({ length: EXPORT_MAX_SELECTED + 1 }, (_, i) => String(i)));
    expect(() => withExportSelection({}, many)).toThrow(/at most 500 selected/);
    expect(() => withExportSelection({}, many, true)).toThrow(/500/);
  });

  it('the button says how many rows it exports', () => {
    expect(exportCaption('Export Excel', 0, false)).toBe('Export Excel');
    expect(exportCaption('Export Excel', 10, false)).toBe('Export Excel (10 selected)');
    expect(exportCaption('تصدير Excel', 3, true)).toBe('تصدير Excel (3 محدد)');
  });

  it('the COD and returns pages send the ticked rows with every export', () => {
    const page = read('src/pages/OmsCodReturnsPages.tsx');
    expect(page.match(/withExportSelection\(listParams, selectedIds, isArabic\)/g)).toHaveLength(5);
    expect(page).not.toMatch(/CodApi\.export(Excel|Pdf)\(listParams\)/);
    expect(page).not.toMatch(/OmsReturnsApi\.exportExcel\(listParams\)/);
    const api = read('src/api/oms.ts');
    expect(api).toContain("api.post<Blob>('/cod/records/export'");
    expect(api).toContain("api.post<Blob>('/cod/records/export.pdf'");
    expect(api).toContain("api.post<Blob>('/oms/returns/export'");
  });
});

describe('nested group-by levels', () => {
  it('choosing a level adds the next dropdown; None removes it and the deeper levels', () => {
    expect(groupDropdownCount([])).toBe(1);
    let levels = setGroupLevel([], 0, 'client');
    expect(levels).toEqual(['client']);
    expect(groupDropdownCount(levels)).toBe(2);
    levels = setGroupLevel(levels, 1, 'city');
    levels = setGroupLevel(levels, 2, 'status');
    expect(levels).toEqual(['client', 'city', 'status']);
    expect(setGroupLevel(levels, 1, 'none')).toEqual(['client']);
    expect(setGroupLevel(levels, 0, 'carrier')).toEqual(['carrier']);
  });

  it('a key is offered once; all six used (batch added, owner 2026-12-19): no extra dropdown', () => {
    expect(groupLevelOptions(['client', 'city'], 2)).toEqual(['product', 'carrier', 'status', 'batch']);
    expect(setGroupLevel(['client'], 1, 'client')).toEqual(['client']);
    expect(groupDropdownCount(['city', 'client', 'product', 'carrier', 'status', 'batch'])).toBe(6);
  });

  it('the list and the export get the levels', () => {
    expect(groupByParam([])).toBeUndefined();
    expect(groupByParam(['client', 'city'])).toBe('client,city');
    const page = read('src/pages/OmsOrdersListPage.tsx');
    expect(page).toContain('groupBy: groupByParam(groupLevels)');
    expect(page).toContain('groupBy: groupLevels.length ? groupLevels : undefined');
    expect(page).toContain('data-testid={`oms-group-by-${level}`}');
  });

  it('the table shows a header per level, nested, with the rows of each group', () => {
    const rows = [
      { id: '1', client: 'Acme', city: 'Aleppo' },
      { id: '2', client: 'Acme', city: 'Aleppo' },
      { id: '3', client: 'Acme', city: 'Homs' },
      { id: '4', client: 'Beta', city: 'Homs' },
    ];
    render(
      <DataTable
        columns={[{ header: 'Id', accessor: (r: (typeof rows)[number]) => r.id }]}
        rows={rows}
        rowKey={(r) => r.id}
        groupBy={(r) => [r.client, r.city]}
      />,
    );
    expect(screen.getAllByTestId('table-group-0').map((e) => e.textContent)).toEqual(['Acme (3)', 'Beta (1)']);
    expect(screen.getAllByTestId('table-group-1').map((e) => e.textContent)).toEqual(['Aleppo (2)', 'Homs (1)', 'Homs (1)']);
  });

  it('a single label still works as before', () => {
    render(
      <DataTable
        columns={[{ header: 'Id', accessor: (r: { id: string; g: string }) => r.id }]}
        rows={[{ id: '1', g: 'A' }, { id: '2', g: 'A' }, { id: '3', g: 'B' }]}
        rowKey={(r) => r.id}
        groupBy={(r) => r.g}
      />,
    );
    expect(screen.getAllByTestId('table-group-0').map((e) => e.textContent)).toEqual(['A (2)', 'B (1)']);
  });
});
