/**
 * Owner list of 2026-12-07 (admin portal):
 *  - no Confirm / Approve by QR (the waybill is printed only after approval);
 *  - the Inventory status cards filter and count on the server (whole list, not one page);
 *  - one Edit button replaces "Edit shipping fee"; after the order left the warehouse it offers only the
 *    audited paths (D-004, D-133). The Ready-to-ship scan fix is tested in m2-09-scan-review.unit.spec.tsx.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { adminEditPlan, MSG_CONTACT_AFTER_DISPATCH } from './oms-admin-edit';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

describe('QR status buttons on the OMS orders list', () => {
  const page = read('src/pages/OmsOrdersListPage.tsx');
  it('has no Confirm by QR or Approve by QR button', () => {
    expect(page).not.toContain("setStatusScan('confirm')");
    expect(page).not.toContain("setStatusScan('approve')");
    expect(page).not.toMatch(/'Confirm by QR'|'Approve by QR'/);
  });
  it('keeps Ready to ship, Handover, Delivered and Failed attempt by QR', () => {
    for (const kind of ['ready', 'handover', 'delivered', 'failed']) {
      expect(page).toContain(`setStatusScan('${kind}')`);
    }
  });
  it('keeps Confirm and Approve as row actions', () => {
    expect(page).toContain("key: 'confirm'");
  });
});

describe('Inventory status cards use the server', () => {
  const page = read('src/pages/InventoryPage.tsx');
  it('sends the selected card as stockLevel and reads the counts from the server', () => {
    expect(page).toMatch(/buildInventoryStockParams\(appliedFilters, appliedWarehouseId, stockStatusFilter\)/);
    expect(page).toContain('levelCountsQuery.data?.levelCounts');
  });
  it('no longer filters or counts only the rows of the current page', () => {
    expect(page).not.toContain('pagination.rows.filter(');
    expect(page).not.toMatch(/for \(const r of pagination\.rows\)/);
  });
});

describe('admin order Edit (owner 2026-12-07; D-004, D-133)', () => {
  const base = { canEditShippingFee: true, canCorrectCod: true, codRecord: null, linesLockedReason: null };

  it('before the order left the warehouse: the full edit', () => {
    expect(adminEditPlan({ ...base, canEditCommercial: true })).toEqual({ mode: 'full' });
  });

  it('after: shipping fee and, once delivered, the audited COD correction; address and products stay locked', () => {
    const plan = adminEditPlan({
      ...base,
      canEditCommercial: false,
      codRecord: { id: 'cod-1', status: 'available' },
      linesLockedReason: 'Products and quantities can no longer be changed: the order left the warehouse.',
    });
    expect(plan).toEqual({
      mode: 'limited',
      fee: true,
      cod: { state: 'open', codRecordId: 'cod-1' },
      lockedReasons: [
        'Products and quantities can no longer be changed: the order left the warehouse.',
        MSG_CONTACT_AFTER_DISPATCH,
      ],
    });
  });

  it('out for delivery (no COD record yet): COD waits for delivery', () => {
    const plan = adminEditPlan({ ...base, canEditCommercial: false });
    expect(plan.mode === 'limited' && plan.cod).toEqual({ state: 'no_record' });
  });

  it.each(['paid_out', 'settled'])('a %s COD is locked (D-010)', (status) => {
    const plan = adminEditPlan({ ...base, canEditCommercial: false, codRecord: { id: 'c', status } });
    expect(plan.mode === 'limited' && plan.cod.state).toBe('locked');
  });

  it('without finance write the COD option is not offered (D-007)', () => {
    const plan = adminEditPlan({ ...base, canEditCommercial: false, canCorrectCod: false });
    expect(plan.mode === 'limited' && plan.cod).toEqual({ state: 'no_right' });
  });

  it('no rights at all: no Edit button', () => {
    expect(
      adminEditPlan({ ...base, canEditCommercial: false, canEditShippingFee: false, canCorrectCod: false }),
    ).toEqual({ mode: 'none' });
  });

  it('the order page has one Edit button and no separate header "Edit shipping fee" button', () => {
    const page = read('src/pages/OmsOrderDetailPage.tsx');
    expect(page).toContain('data-testid="order-edit"');
    expect(page.match(/>\s*Edit shipping fee\s*</g) ?? []).toHaveLength(0);
    // the small pen next to the fee in the Pricing card stays
    expect(page).toContain('setEditShippingFeeOpen(true)');
    // ...and keeps its own accessible name, distinct from the order Edit button
    expect(page).toContain('aria-label="Edit shipping fee"');
  });

  it('the limited window offers no product, quantity, price or address field', () => {
    const modal = read('src/components/oms/OmsOrderEditModal.tsx');
    expect(modal).not.toMatch(/TextField|<input/);
  });
});
