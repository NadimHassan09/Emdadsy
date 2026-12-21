/**
 * Owner list of 2026-12-07 (admin portal):
 *  - no Confirm / Approve by QR (the waybill is printed only after approval);
 *  - the Inventory status cards filter and count on the server (whole list, not one page);
 *  - one Edit button replaces "Edit shipping fee"; since D-151 (2026-12-20) it opens the same full window
 *    everywhere and in any order status. The Ready-to-ship scan fix is tested in m2-09-scan-review.unit.spec.tsx.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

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

describe('admin order Edit: one window everywhere (owner 2026-12-20, D-151)', () => {
  const OMS_EDIT_PLACES = [
    'src/pages/OmsOrderDetailPage.tsx',
    'src/pages/OmsOrdersListPage.tsx',
    'src/components/oms/useOmsOrderRowActions.tsx',
    'src/components/oms/OmsBulkShippingDetailsModal.tsx',
  ];

  it.each(OMS_EDIT_PLACES)('%s opens the shared edit window', (file) => {
    const src = read(file);
    expect(src).toContain('<OmsOrderEditWindow');
    expect(src).not.toMatch(/OmsOrderFormModal|OmsOrderEditModal|adminEditPlan/);
  });

  it('the order page has one Edit button; the fee and COD shortcuts open the same window', () => {
    const page = read('src/pages/OmsOrderDetailPage.tsx');
    expect(page).toContain('data-testid="order-edit"');
    expect(page.match(/>\s*Edit shipping fee\s*</g) ?? []).toHaveLength(0);
    expect(page).not.toContain('OmsEditShippingFeeModal');
    expect(page).toContain('aria-label="Edit shipping fee"');
  });

  it('the creation page and the window use the same form, and neither links to the COD page', () => {
    expect(read('src/pages/OmsOrderCreatePage.tsx')).toContain('<OmsOrderFormFields');
    const window = read('src/components/oms/OmsOrderEditWindow.tsx');
    expect(window).toContain('<OmsOrderFormFields');
    expect(window + read('src/components/oms/OmsOrderFormFields.tsx')).not.toContain('/oms/cod/');
  });

  it.each([
    ['src/pages/InboundListPage.tsx', '<InboundOrderEditWindow'],
    ['src/components/orders/AdminInboundOrderSummary.tsx', '<InboundOrderEditWindow'],
    ['src/pages/OutboundListPage.tsx', '<OutboundOrderEditWindow'],
    ['src/components/orders/AdminOutboundOrderSummary.tsx', '<OutboundOrderEditWindow'],
  ])('%s opens %s', (file, tag) => {
    expect(read(file)).toContain(tag);
  });
});
