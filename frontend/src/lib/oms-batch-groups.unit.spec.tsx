// @vitest-environment jsdom
/**
 * Owner 2026-12-19: no batch pages any more. A batch is a label on orders in the OMS orders table:
 * an automatic ID and an optional name, orders at any status, an order in as many batches as needed.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DataTable } from '@ds5';
import { OmsPickBatchModal } from '../components/oms/OmsPickBatchModal';
import { bulkInParts, mergeBulkParts } from './bulk-parts';
import { parseOmsOrdersSearchParams } from './m1-08-dashboards';
import { batchesOf, omsBatchLabel, sharedBatches, uniqueOrders, type OmsOrderBatch } from './oms-batch-groups';
import { buildOmsOrdersListParams } from './oms-orders-list-filters';

afterEach(cleanup);

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const batch = (n: number, name: string | null = null, matchingCount = 2): OmsOrderBatch => ({
  id: `b${n}`,
  batchNumber: `BATCH-${n}`,
  name,
  matchingCount,
});

describe('batch label', () => {
  it('shows the ID, and the name only when there is one', () => {
    expect(omsBatchLabel(batch(12))).toBe('BATCH-12');
    expect(omsBatchLabel(batch(12, '  '))).toBe('BATCH-12');
    expect(omsBatchLabel(batch(12, 'Morning shift'))).toBe('BATCH-12 · Morning shift');
  });

  it('batchesOf and sharedBatches: an order can be in several batches', () => {
    const orders = [{ batches: [batch(2), batch(1)] }, { batches: [batch(1)] }, { batches: [] }];
    expect(batchesOf(orders).map((b) => [b.batch.id, b.count])).toEqual([['b2', 1], ['b1', 2]]);
    expect(sharedBatches(orders)).toEqual([]);
    expect(sharedBatches(orders.slice(0, 2)).map((b) => b.id)).toEqual(['b1']);
    expect(sharedBatches([])).toEqual([]);
  });

  it('an order listed under two batches is acted on once', () => {
    expect(uniqueOrders([{ id: '1' }, { id: '2' }, { id: '1' }])).toEqual([{ id: '1' }, { id: '2' }]);
  });
});

describe('batch filter', () => {
  it('is sent to the list, and a link can open one batch', () => {
    expect(buildOmsOrdersListParams({ batchId: 'b1' }).batchId).toBe('b1');
    expect(buildOmsOrdersListParams({}).batchId).toBeUndefined();
    expect(parseOmsOrdersSearchParams(new URLSearchParams('batch=b1')).batchId).toBe('b1');
  });
});

describe('an order in several batches', () => {
  it('asks which batch is meant, with how many of the selected orders are in it', () => {
    const pick = vi.fn();
    render(
      <OmsPickBatchModal
        title="Remove from which batch?"
        text=""
        options={[{ batch: batch(1, 'Morning'), count: 2 }, { batch: batch(2), count: 1 }]}
        isArabic={false}
        onPick={pick}
        onClose={() => undefined}
      />,
    );
    expect(screen.getByTestId('pick-batch').textContent).toContain('BATCH-1 · Morning2 of the selected orders');
    fireEvent.click(screen.getByText('BATCH-2'));
    expect(pick).toHaveBeenCalledWith('b2');
  });

  it('create and add never move an order; remove names one batch', () => {
    for (const f of ['src/api/oms.ts', 'src/components/oms/OmsCreateBatchModal.tsx', 'src/components/oms/OmsAddToBatchModal.tsx'])
      expect(read(f)).not.toMatch(/ORDERS_IN_OTHER_BATCH|\bmove:|\bmoved\b/);
    expect(read('src/api/oms.ts')).toContain('`/oms/batches/${id}/remove-orders`');
  });

  it('the table shows the same order in two groups, and one tick selects it in both', () => {
    const toggle = vi.fn();
    render(
      <DataTable
        columns={[{ key: 'id', label: 'Id', render: (r: { id: string; g: string }) => r.id }]}
        rows={[{ id: '1', g: 'BATCH-2' }, { id: '1', g: 'BATCH-1' }, { id: '2', g: 'BATCH-1' }]}
        rowKey={(r) => r.id}
        rowLabel={(r) => r.id}
        groupBy={(r) => r.g}
        selection={{ selected: new Set(['1']), onToggle: toggle, onToggleAll: () => undefined }}
      />,
    );
    expect(screen.getAllByText('1', { selector: 'td' })).toHaveLength(2);
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(3); // both rows and the BATCH-2 group
  });
});

describe('bulk actions on a large batch run in parts of 100', () => {
  const ids = Array.from({ length: 250 }, (_, i) => `o${i}`);
  it('sends every order once and adds the answers up', async () => {
    const run = vi.fn(async (part: string[]) => ({ requested: part.length, failed: 1, failures: [part[0]] }));
    const res = await bulkInParts(ids, run);
    expect(run.mock.calls.map(([p]) => p.length)).toEqual([100, 100, 50]);
    expect(run.mock.calls.flatMap(([p]) => p)).toEqual(ids);
    expect(res).toEqual({ requested: 250, failed: 3, failures: ['o0', 'o100', 'o200'] });
  });
  it('says how many were sent before a part failed', async () => {
    let n = 0;
    await expect(
      bulkInParts(ids, async () => {
        n += 1;
        if (n === 2) throw new Error('Server busy');
        return { requested: 100 };
      }),
    ).rejects.toThrow('100 / 250: Server busy');
  });
  it('joins list answers', () => {
    expect(mergeBulkParts([[1], [2, 3]])).toEqual([1, 2, 3]);
  });
  it('every bulk call of the orders list goes through it', () => {
    const oms = read('src/api/oms.ts');
    for (const url of ['approve', 'confirm', 'cancel', 'delivered', 'returned', 'failed-delivery', 'cancel-shipments'])
      expect(oms).toMatch(new RegExp(`bulkInParts\\(ids, \\(part\\) =>\\s*api\\s*\\.post<[^>]+>\\('/oms/orders/${url}-bulk'`));
    expect(read('src/api/outbound.ts').match(/bulkInParts\(ids/g)).toHaveLength(3);
  });
});

describe('the group header in the table', () => {
  it('shows "on this page / in the whole list" and its action', () => {
    const only = vi.fn();
    render(
      <DataTable
        columns={[{ key: 'id', label: 'Id', render: (r: { id: string; g: string }) => r.id }]}
        rows={[
          { id: '1', g: 'BATCH-1' },
          { id: '2', g: 'BATCH-1' },
          { id: '3', g: 'Not in a batch' },
        ]}
        rowKey={(r) => r.id}
        groupBy={(r) => r.g}
        groupHeader={(r) =>
          r.g === 'BATCH-1' ? { total: 1000, action: <button onClick={only}>Show only this batch</button> } : undefined
        }
      />,
    );
    const heads = screen.getAllByTestId('table-group-0');
    expect(heads[0].textContent).toContain('2 / 1,000');
    expect(heads[1].textContent).toBe('Not in a batch1');
    fireEvent.click(screen.getByText('Show only this batch'));
    expect(only).toHaveBeenCalledOnce();
  });
});

describe('the batch pages are gone', () => {
  it('no sidebar entry, tab or page; old links go to the orders list', () => {
    expect(read('src/lib/rbac.ts')).not.toContain('/oms/batches');
    expect(read('src/lib/section-sub-nav.ts')).not.toContain('/oms/batches');
    const router = read('src/router.tsx');
    expect(router).not.toMatch(/OmsBatch(es|Detail)Page/);
    expect(router).toContain('/orders/oms?batch=');
  });
});

describe('group by None is a plain list (owner 2026-12-19, after testing)', () => {
  it('the table groups by batch only when Batch is chosen', () => {
    const page = read('src/pages/OmsOrdersListPage.tsx');
    expect(page).not.toMatch(/batchesFirst|tableRows\.some\(/);
    expect(page).toMatch(/groupBy=\{\s*groupLevels\.length > 0\s*\?[\s\S]{0,250}: undefined\s*\}/);
  });
});
