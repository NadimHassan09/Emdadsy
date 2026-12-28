import { formCurrency } from '../../../shared/lib/order-form-currency';
import { tr } from './ui-text';

/**
 * D-146 (owner 2026-12-18): staff change an order's COD to any amount of 0 or more, or take broken
 * units off it at their order-line price (0 when everything is broken). Same rules as the backend
 * (`backend/src/modules/cod/cod-set-amount.rule.ts`); the server computes the broken-units amount again.
 */

export type CodEditMode = 'amount' | 'broken';

export type CodEditLine = {
  productId: string;
  label: string;
  quantity: number;
  unitPrice: number | null;
};

export type CodEditDraft = {
  mode: CodEditMode;
  /** Typed new amount (mode amount). */
  amount: string;
  /** Broken units per product id (mode broken). */
  broken: Record<string, string>;
  reason: string;
};

export const COD_EDIT_REASON_MIN = 3;

export const emptyCodEditDraft = (mode: CodEditMode = 'amount'): CodEditDraft => ({
  mode,
  amount: '',
  broken: {},
  reason: '',
});

const round = (n: number) => Math.round(n * 10000) / 10000;

/** The broken units entered (> 0), checked against the ordered quantity and the line price. */
export function brokenEntries(lines: CodEditLine[], broken: Record<string, string>) {
  const out: Array<{ productId: string; quantity: number; line: CodEditLine }> = [];
  for (const line of lines) {
    const raw = (broken[line.productId] ?? '').trim();
    if (raw === '') continue;
    const q = Number(raw);
    if (!Number.isFinite(q) || q <= 0) continue;
    out.push({ productId: line.productId, quantity: q, line });
  }
  return out;
}

/** The COD after the change, or null when the draft does not give one yet. */
export function nextCodAmount(current: number, lines: CodEditLine[], draft: CodEditDraft): number | null {
  if (draft.mode === 'amount') {
    if (draft.amount.trim() === '') return null;
    const n = Number(draft.amount);
    return Number.isFinite(n) ? round(n) : null;
  }
  const entries = brokenEntries(lines, draft.broken);
  if (entries.length === 0) return null;
  const off = entries.reduce((t, e) => t + (e.line.unitPrice ?? 0) * e.quantity, 0);
  return round(Math.max(0, current - off));
}

/** Why the draft cannot be saved, or null. */
export function codEditProblem(current: number, lines: CodEditLine[], draft: CodEditDraft, currency?: string | null): string | null {
  if (draft.mode === 'broken') {
    for (const line of lines) {
      const raw = (draft.broken[line.productId] ?? '').trim();
      if (raw === '') continue;
      const q = Number(raw);
      if (!Number.isFinite(q) || q < 0) return tr('Broken units must be 0 or more.', 'يجب أن يكون عدد الوحدات التالفة 0 أو أكثر.');
      if (!Number.isInteger(q)) return tr('Broken units must be a whole number.', 'يجب أن يكون عدد الوحدات التالفة عدداً صحيحاً.');
      if (q > line.quantity) {
        return tr(
          `${line.label}: at most ${line.quantity} broken (the ordered quantity).`,
          `${line.label}: الحد الأقصى ${line.quantity} وحدة تالفة (الكمية المطلوبة).`,
        );
      }
      if (q > 0 && line.unitPrice == null) {
        return tr(
          `${line.label} has no price, so its COD share is unknown. Type the new COD instead.`,
          `${line.label} بلا سعر، لذا لا يُعرف نصيبه من المبلغ. أدخل المبلغ الجديد بدلاً من ذلك.`,
        );
      }
    }
    if (brokenEntries(lines, draft.broken).length === 0) {
      return tr('Enter how many units are broken.', 'أدخل عدد الوحدات التالفة.');
    }
  } else {
    if (draft.amount.trim() === '') return tr('Enter the new COD amount.', 'أدخل مبلغ التحصيل الجديد.');
    const n = Number(draft.amount);
    if (!Number.isFinite(n)) return tr('Enter a number.', 'أدخل رقماً.');
    if (n < 0) return tr('The COD cannot be below 0.', 'لا يمكن أن يكون المبلغ أقل من 0.');
  }
  const next = nextCodAmount(current, lines, draft);
  if (next !== null && formCurrency(currency) === 'SYP' && !Number.isInteger(next)) {
    return tr('Amounts in lira are whole numbers.', 'المبالغ بالليرة أرقام صحيحة بدون كسور.');
  }
  if (next !== null && next === round(current)) {
    return tr('The new COD is the same as the current one.', 'المبلغ الجديد مطابق للمبلغ الحالي.');
  }
  if (draft.reason.trim().length < COD_EDIT_REASON_MIN) {
    return tr('A reason is required (at least 3 characters).', 'السبب مطلوب (3 أحرف على الأقل).');
  }
  return null;
}

/** The request body for `CodApi.setAmount` / `CodApi.setOrderAmount`. */
export function codEditPayload(lines: CodEditLine[], draft: CodEditDraft) {
  const reason = draft.reason.trim();
  if (draft.mode === 'broken') {
    return {
      brokenUnits: brokenEntries(lines, draft.broken).map((e) => ({ productId: e.productId, quantity: e.quantity })),
      reason,
    };
  }
  return { amount: Number(draft.amount), reason };
}

/** The order lines as the COD change needs them (one row per product, quantities added up). */
export function codEditLinesFromOrder(
  order:
    | {
        lines?: Array<{
          productId: string;
          requestedQuantity: string | number;
          unitPrice?: string | number | null;
          product?: { sku?: string | null; name?: string | null } | null;
        }>;
      }
    | null
    | undefined,
): CodEditLine[] {
  const byProduct = new Map<string, CodEditLine>();
  for (const l of order?.lines ?? []) {
    const prev = byProduct.get(l.productId);
    const qty = Number(l.requestedQuantity) || 0;
    const price = l.unitPrice == null || l.unitPrice === '' ? null : Number(l.unitPrice);
    if (prev) {
      prev.quantity += qty;
      if (prev.unitPrice == null) prev.unitPrice = price;
    } else {
      const label = [l.product?.sku, l.product?.name].filter(Boolean).join(' — ') || l.productId.slice(0, 8);
      byProduct.set(l.productId, { productId: l.productId, label, quantity: qty, unitPrice: price });
    }
  }
  return [...byProduct.values()];
}
