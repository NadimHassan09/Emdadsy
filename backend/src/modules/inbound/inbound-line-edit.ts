import { BadRequestException } from '@nestjs/common';

/**
 * P-008 (client 2026-12-19): staff change the products and quantities of an inbound order (fewer
 * arrived, or an item did not come) with "Save plan". Only before approval: approving writes the line
 * ids and quantities into the receiving task, so later line changes would no longer match it.
 */
export const INBOUND_LINES_LOCKED_MESSAGE =
  'Products and quantities can only change before the order is approved. / لا يمكن تغيير المنتجات والكميات إلا قبل الموافقة على الطلب.';

const LINES_EDITABLE = new Set(['draft', 'pending_approval']);

export function inboundLinesEditable(status: string | null | undefined): boolean {
  return !!status && LINES_EDITABLE.has(status);
}

export type ExistingInboundLine = { id: string; productId: string; expectedQuantity: number; lineNumber: number };
export type NextInboundLine = { productId: string; expectedQuantity: number };

export type InboundLineEdit = {
  updates: Array<{ id: string; expectedQuantity: number }>;
  deletes: string[];
  creates: Array<{ productId: string; expectedQuantity: number; lineNumber: number }>;
  changed: boolean;
};

/** What to change on the order lines so they become `next` (matched by product). */
export function planInboundLineEdit(existing: ExistingInboundLine[], next: NextInboundLine[]): InboundLineEdit {
  if (next.length === 0) throw new BadRequestException('Add at least one product line.');
  const seen = new Set<string>();
  for (const l of next) {
    if (seen.has(l.productId)) {
      throw new BadRequestException('Duplicate product line: Each product can only appear once on the order.');
    }
    seen.add(l.productId);
    if (!Number.isFinite(l.expectedQuantity) || l.expectedQuantity <= 0) {
      throw new BadRequestException('Each line needs a quantity above 0.');
    }
  }

  const byProduct = new Map(existing.map((l) => [l.productId, l]));
  const updates: InboundLineEdit['updates'] = [];
  const creates: InboundLineEdit['creates'] = [];
  let lineNumber = existing.reduce((max, l) => Math.max(max, l.lineNumber), 0);
  for (const l of next) {
    const cur = byProduct.get(l.productId);
    if (!cur) creates.push({ productId: l.productId, expectedQuantity: l.expectedQuantity, lineNumber: ++lineNumber });
    else if (cur.expectedQuantity !== l.expectedQuantity) updates.push({ id: cur.id, expectedQuantity: l.expectedQuantity });
  }
  const deletes = existing.filter((l) => !seen.has(l.productId)).map((l) => l.id);
  return { updates, deletes, creates, changed: updates.length + deletes.length + creates.length > 0 };
}

/**
 * Approve guard: every order line has a plan line with the same quantity and the plan has no other
 * product. Receiving counts the order lines and putaway follows the plan, so a mismatch would receive
 * stock that never came (INB-2026-00152: the plan lost a 50-unit line the order still had).
 */
export function inboundPlanLinesMismatch(
  lines: Array<{ productId: string; expectedQuantity: number }>,
  plan: { lines: Array<{ productId: string; expectedQty: number }> },
): string | null {
  const planBy = new Map(plan.lines.map((l) => [l.productId, l.expectedQty]));
  const linesBy = new Set(lines.map((l) => l.productId));
  const differs =
    lines.some((l) => planBy.get(l.productId) !== l.expectedQuantity) ||
    plan.lines.some((l) => !linesBy.has(l.productId));
  return differs
    ? 'The warehouse plan does not match the order products and quantities. Open Edit plan and save it again before approving. / خطة المستودع لا تطابق منتجات وكميات الطلب. افتح تعديل الخطة واحفظها مجدداً قبل الموافقة.'
    : null;
}
