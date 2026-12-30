/**
 * Milestone 5: what the Shipping Fee Rates page shows and sends.
 * FIN-0022: settings the backend does not have are shown as "not configured", never as invented
 * defaults; the calculator says which values are missing.
 * FIN-0023: a group with a custom weight policy sends its thresholds; the global policy sends none.
 */

import { ltrText } from '../../../shared/lib/money-text';
export type FeeSettingsFromServer = {
  currency: string;
  baseWeightKg: string | null;
  incrementKg: string | null;
  incrementCharge: string | null;
};

export type SettingsForm = {
  baseWeightKg: string;
  incrementKg: string;
  incrementCharge: string;
  configured: boolean;
};

type Lang = 'en' | 'ar';

const blank = (v: string | null | undefined) => v == null || String(v).trim() === '';

export function settingsFormFromServer(s: FeeSettingsFromServer | null | undefined): SettingsForm {
  const baseWeightKg = s?.baseWeightKg ?? '';
  const incrementKg = s?.incrementKg ?? '';
  const incrementCharge = s?.incrementCharge ?? '';
  return {
    baseWeightKg,
    incrementKg,
    incrementCharge,
    configured: !blank(baseWeightKg) && !blank(incrementKg) && !blank(incrementCharge),
  };
}

const LABELS: Record<'base' | 'step' | 'charge', Record<Lang, string>> = {
  base: { en: 'Base weight included (kg)', ar: 'الوزن الأساسي المشمول (كغ)' },
  step: { en: 'Additional weight increment (kg)', ar: 'زيادة الوزن الإضافية (كغ)' },
  charge: { en: 'Charge per increment (USD)', ar: 'الرسم لكل زيادة (دولار)' },
};

export function missingWeightSettings(s: FeeSettingsFromServer | null | undefined, lang: Lang): string[] {
  const out: string[] = [];
  if (blank(s?.baseWeightKg)) out.push(LABELS.base[lang]);
  if (blank(s?.incrementKg)) out.push(LABELS.step[lang]);
  if (blank(s?.incrementCharge)) out.push(LABELS.charge[lang]);
  return out;
}

export function weightPolicyLabel(s: FeeSettingsFromServer | null | undefined, lang: Lang): string {
  const f = settingsFormFromServer(s);
  if (!f.configured) return lang === 'ar' ? 'غير مُعدّ' : 'Not configured';
  return lang === 'ar'
    ? `حتى ${f.baseWeightKg} كغ، +$${f.incrementCharge} لكل ${f.incrementKg} كغ تبدأ`
    : `Up to ${f.baseWeightKg} kg, +$${f.incrementCharge} per started ${f.incrementKg} kg`;
}

export type GroupDraft = {
  nameAr: string;
  nameEn: string;
  areaCategory: 'region' | 'rural' | 'mixed' | 'custom';
  baseRate: string;
  active: boolean;
  locations: unknown[];
  companyId?: string | null;
  reassign?: boolean;
  policyMode: 'default' | 'custom';
  customIncWeight: string;
  customStepWeight: string;
  customStepCharge: string;
};

export function groupRequestBody(d: GroupDraft) {
  const own = d.policyMode === 'custom';
  return {
    ...(d.companyId !== undefined ? { companyId: d.companyId || null } : {}),
    nameAr: d.nameAr.trim(),
    nameEn: d.nameEn.trim() || null,
    areaCategory: d.areaCategory,
    baseRate: Number(d.baseRate),
    active: d.active,
    locations: d.locations,
    ...(d.reassign ? { reassign: true } : {}),
    baseWeightKg: own ? Number(d.customIncWeight) : null,
    incrementKg: own ? Number(d.customStepWeight) : null,
    incrementCharge: own ? Number(d.customStepCharge) : null,
  };
}

/** The group's saved policy as the drawer state (custom only when it has its own thresholds). */
export function groupPolicyFromServer(g: {
  baseWeightKg?: string | null;
  incrementKg?: string | null;
  incrementCharge?: string | null;
}): Pick<GroupDraft, 'policyMode' | 'customIncWeight' | 'customStepWeight' | 'customStepCharge'> {
  const own = !blank(g.baseWeightKg) && !blank(g.incrementKg) && !blank(g.incrementCharge);
  return {
    policyMode: own ? 'custom' : 'default',
    customIncWeight: g.baseWeightKg ?? '',
    customStepWeight: g.incrementKg ?? '',
    customStepCharge: g.incrementCharge ?? '',
  };
}

/** FIN-0035 / FIN-0213: the effective carrier cost as the backend sends it (admin only). */
export type CarrierCostView = {
  usd: string | null;
  source: 'manual' | 'carrier' | null;
  originalAmount: string | null;
  originalCurrency: string | null;
  fxRate: string | null;
  fxRateDate: string | null;
  missing: 'no_cost' | 'no_rate' | 'no_shipment' | 'no_currency' | null;
  /** D-183: the dollars are at today's rate; the settlement may use another one. */
  estimated?: boolean;
};

/** D-183: both codes of a carrier mean the same lira; people read SYP, in both languages (D-189). */
export const carrierCurrencyText = (code: string | null | undefined): string =>
  code === 'SYP_NEW' ? 'SYP' : (code ?? '');

export function carrierCostLine(c: CarrierCostView | null | undefined, lang: Lang): string {
  const ar = lang === 'ar';
  if (!c || (c.usd == null && c.originalAmount == null)) return ar ? 'غير متوفرة' : 'Missing';
  const source = c.source === 'manual' ? (ar ? 'يدوي' : 'manual') : ar ? 'الناقل' : 'carrier';
  if (c.missing === 'no_currency') {
    return `${c.originalAmount} · ${ar ? 'العملة غير معروفة' : 'currency unknown'}`;
  }
  // Owner rule 2026-12-12 (all carriers): the fee in the currency the carrier charges; the USD value is
  // only added when a rate is known (the margin needs it, the fee does not).
  if (c.originalCurrency && c.originalCurrency !== 'USD') {
    const fee = `${c.originalAmount} ${carrierCurrencyText(c.originalCurrency)}`;
    const own = `${ar ? ltrText(fee) : fee} · ${source}`;
    if (c.usd == null) return own;
    const estimate = c.estimated ? (ar ? 'تقديري: ' : 'estimate: ') : '';
    const date = c.fxRateDate ? `, ${c.fxRateDate}` : '';
    return `${own} (${estimate}$${c.usd} ${ar ? 'بسعر' : 'at'} ${c.fxRate} ${ar ? 'للدولار' : 'per USD'}${date})`;
  }
  return `$${c.usd} · ${source}`;
}

/** FIN-0023: the "Additional charge" line of the example; an incomplete policy is not configured. */
export function additionalChargeText(
  charge: string | number | null | undefined,
  stepKg: string | number | null | undefined,
  lang: Lang,
): string {
  if (blank(charge == null ? null : String(charge)) || blank(stepKg == null ? null : String(stepKg))) {
    return lang === 'ar' ? 'غير مُعدّ' : 'Not configured';
  }
  return lang === 'ar' ? `+$${charge} لكل ${stepKg} كغ تبدأ` : `+$${charge} per ${stepKg} kg started`;
}

/** FIN-0038: shipping margin as money, sign before the dollar (-$2.00), with the loss flag. */
export function marginText(m: { margin: string | number | null; loss: boolean }, lang: Lang): string {
  if (m.margin == null) return '—';
  const n = Number(m.margin);
  const money = `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2)}`;
  return m.loss ? `${money} · ${lang === 'ar' ? 'خسارة' : 'loss'}` : money;
}

/** The shipping margin of an order as its page says it. D-183: an estimate until the settlement fixes the rate. */
export function marginLine(m: { margin: string | number | null; loss: boolean } | null | undefined, cost: CarrierCostView | null | undefined, lang: Lang): string {
  const ar = lang === 'ar';
  if (m?.margin != null) return cost?.estimated ? `${marginText(m, lang)} · ${ar ? 'تقديري' : 'estimate'}` : marginText(m, lang);
  if (cost?.missing === 'no_rate') return ar ? 'غير معروف بعد: لا يوجد سعر صرف' : 'Not known yet: there is no exchange rate';
  return ar ? 'لا توجد تكلفة شحن بعد' : 'No carrier cost yet';
}

/** FIN-0039: a shipping fee change needs a reason of at least 3 characters (as the backend). */
export function hasFeeReason(reason: string | null | undefined): boolean {
  return (reason ?? '').trim().length >= 3;
}
