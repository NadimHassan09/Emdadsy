/**
 * P-008 (client 2026-12-19): on the edit inbound page, "Save plan" must also send the products and
 * quantities while they can change (before approval), and lock them after, instead of looking
 * editable and losing the change.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { inboundLinesEditable, inboundPlanUpdateBody } from './inbound-plan-edit';

const base = {
  executionMode: 'admin' as const,
  executionPlan: undefined,
  expectedArrivalDate: '2026-12-21',
  notes: undefined,
  lines: [
    { productId: 'p1', expectedQuantity: 20 },
    { productId: 'p3', expectedQuantity: 15 },
  ],
};

describe('P-008 the edit inbound page saves the lines while they can change', () => {
  it('draft and awaiting approval can change the lines; approved or later cannot', () => {
    expect(inboundLinesEditable('draft')).toBe(true);
    expect(inboundLinesEditable('pending_approval')).toBe(true);
    for (const s of ['confirmed', 'in_progress', 'partially_received', 'completed', 'cancelled', undefined] as const) {
      expect(inboundLinesEditable(s)).toBe(false);
    }
  });

  it('the body carries the lines only when they can change', () => {
    expect(inboundPlanUpdateBody({ ...base, linesEditable: true }).lines).toEqual(base.lines);
    expect(inboundPlanUpdateBody({ ...base, linesEditable: false })).not.toHaveProperty('lines');
    expect(inboundPlanUpdateBody({ ...base, linesEditable: false }).expectedArrivalDate).toBe('2026-12-21');
  });

  // D-151 (owner 2026-12-20): staff edit inbound orders in one window, in any status, so the edit
  // page that locked the lines after approval is gone. P-008's point still holds: products and
  // quantities changed in the edit are sent and saved, never shown as editable and then lost.
  it('the edit window sends the changed products and quantities with the edit (D-151)', () => {
    const src = readFileSync(resolve(__dirname, '../components/orders/InboundOrderForm.tsx'), 'utf8');
    expect(src).toContain('InboundApi.edit(');
    expect(src).toContain('...(linesChanged ? { lines: productLinesNow } : {})');
    const page = readFileSync(resolve(__dirname, '../pages/orders/InboundCreatePage.tsx'), 'utf8');
    expect(page).not.toContain('InboundApi.updatePlan(');
  });
});
