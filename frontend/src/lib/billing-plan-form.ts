import { tr } from './ui-text';
/**
 * Milestone 8 (FIN-0066): the one billing plan form, used in company creation and plan edit.
 * Mirrors the API checks (backend `validatePlanInput`) so mistakes show before saving.
 * Volume is never charged (D-022): the form offers no volume fees.
 */

export const PLAN_ORDER_TYPES = ['inbound', 'outbound', 'oms'] as const;
export type PlanOrderType = (typeof PLAN_ORDER_TYPES)[number];

export const RULE_KEYS = [
  'baseWeightKg',
  'baseUnits',
  'basePrice',
  'weightStepKg',
  'weightStepPrice',
  'unitStep',
  'unitStepPrice',
] as const;
export type RuleKey = (typeof RULE_KEYS)[number];

export type PlanRuleForm = Record<RuleKey, string>;
export type PlanForm = {
  cycleLengthDays: string;
  fixedSubscriptionFee: string;
  codFeePercent: string;
  rules: Record<PlanOrderType, PlanRuleForm>;
};

export type PlanRulePayload = Record<RuleKey, number>;
export type PlanPayload = {
  cycleLengthDays: number;
  fixedSubscriptionFee: number;
  codFeePercent: number;
  rules: Record<PlanOrderType, PlanRulePayload>;
};

/** Values the API returns (strings or numbers). */
export type PlanLike = {
  cycleLengthDays?: number | string | null;
  fixedSubscriptionFee?: number | string | null;
  codFeePercent?: number | string | null;
  rules?: Partial<Record<PlanOrderType, Partial<Record<RuleKey, number | string | null>>>> | null;
};

export function emptyRule(): PlanRuleForm {
  return {
    baseWeightKg: '0',
    baseUnits: '0',
    basePrice: '0',
    weightStepKg: '0',
    weightStepPrice: '0',
    unitStep: '0',
    unitStepPrice: '0',
  };
}

/** A new company starts with a zero plan on a 30-day cycle (the admin fills in the prices). */
export function emptyPlanForm(): PlanForm {
  return {
    cycleLengthDays: '30',
    fixedSubscriptionFee: '0',
    codFeePercent: '0',
    rules: { inbound: emptyRule(), outbound: emptyRule(), oms: emptyRule() },
  };
}

function str(v: number | string | null | undefined, fallback = '0'): string {
  if (v === null || v === undefined || v === '') return fallback;
  return String(v);
}

/** D-182: while new orders are in SYP the server sends the plan without its dollar prices to everyone but a super admin. */
export const planPricesHidden = (plan: PlanLike | null | undefined): boolean => !!plan && plan.fixedSubscriptionFee === null;

export function planFormFromPlan(plan: PlanLike | null | undefined): PlanForm {
  const form = emptyPlanForm();
  if (!plan) return form;
  form.cycleLengthDays = str(plan.cycleLengthDays, '30');
  form.fixedSubscriptionFee = str(plan.fixedSubscriptionFee);
  form.codFeePercent = str(plan.codFeePercent);
  for (const type of PLAN_ORDER_TYPES) {
    const r = plan.rules?.[type];
    if (!r) continue;
    for (const key of RULE_KEYS) form.rules[type][key] = str(r[key]);
  }
  return form;
}

const TYPE_LABEL: Record<PlanOrderType, string> = { inbound: 'Inbound', outbound: 'Outbound', oms: 'OMS' };

const TYPE_LABEL_AR: Record<PlanOrderType, string> = { inbound: 'الوارد', outbound: 'الصادر', oms: 'OMS' };

export const RULE_LABELS: Record<RuleKey, { en: string; ar: string; integer?: boolean; money?: boolean }> = {
  baseWeightKg: { en: 'Base weight (kg)', ar: 'الوزن الأساسي (كغ)' },
  baseUnits: { en: 'Base units', ar: 'الوحدات الأساسية', integer: true },
  basePrice: { en: 'Base price (USD)', ar: 'السعر الأساسي (دولار)', money: true },
  weightStepKg: { en: 'Weight step (kg)', ar: 'شريحة الوزن (كغ)' },
  weightStepPrice: { en: 'Price per weight step (USD)', ar: 'سعر شريحة الوزن (دولار)', money: true },
  unitStep: { en: 'Unit step', ar: 'شريحة الوحدات', integer: true },
  unitStepPrice: { en: 'Price per unit step (USD)', ar: 'سعر شريحة الوحدات (دولار)', money: true },
};

function decimals(raw: string): number {
  const i = raw.indexOf('.');
  return i < 0 ? 0 : raw.length - i - 1;
}

function num(raw: string): number | null {
  const t = raw.trim();
  if (t === '' || !/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export type PlanFormErrors = Partial<Record<string, string>>;

/** Field key for errors: `cycleLengthDays`, `rules.oms.basePrice`, ... */
export function validatePlanForm(form: PlanForm): PlanFormErrors {
  const errors: PlanFormErrors = {};
  const days = num(form.cycleLengthDays);
  if (days === null || !Number.isInteger(days) || days < 1 || days > 366) {
    errors.cycleLengthDays = tr('Cycle length must be a whole number of days from 1 to 366.', 'يجب أن يكون طول الدورة عدداً صحيحاً من الأيام بين 1 و366.');
  }
  const sub = num(form.fixedSubscriptionFee);
  if (sub === null || decimals(form.fixedSubscriptionFee.trim()) > 2) {
    errors.fixedSubscriptionFee = tr('Subscription must be an amount from 0, with at most 2 decimals.', 'يجب أن يكون الاشتراك مبلغاً من 0 وبخانتين عشريتين على الأكثر.');
  }
  const pct = num(form.codFeePercent);
  if (pct === null || pct > 100 || decimals(form.codFeePercent.trim()) > 2) {
    errors.codFeePercent = tr('COD fee must be a percentage from 0 to 100, with at most 2 decimals.', 'يجب أن تكون رسوم التحصيل نسبة من 0 إلى 100 وبخانتين عشريتين على الأكثر.');
  }
  for (const type of PLAN_ORDER_TYPES) {
    const rule = form.rules[type];
    for (const key of RULE_KEYS) {
      const meta = RULE_LABELS[key];
      const raw = rule[key].trim();
      const v = num(raw);
      const tooPrecise = meta.money ? decimals(raw) > 2 : decimals(raw) > 3;
      if (v === null || (meta.integer && !Number.isInteger(v)) || tooPrecise) {
        errors[`rules.${type}.${key}`] = tr(`${TYPE_LABEL[type]} ${meta.en.toLowerCase()} must be ${meta.integer ? 'a whole number' : 'a number'} from 0.`, `${TYPE_LABEL_AR[type]}: يجب أن يكون «${meta.ar}» ${meta.integer ? 'عدداً صحيحاً' : 'عدداً'} من 0.`);
      }
    }
    if ((num(rule.weightStepPrice) ?? 0) > 0 && (num(rule.weightStepKg) ?? 0) <= 0) {
      errors[`rules.${type}.weightStepKg`] = tr(`${TYPE_LABEL[type]} weight step price needs a weight step above 0.`, `${TYPE_LABEL_AR[type]}: سعر شريحة الوزن يتطلب شريحة وزن أكبر من 0.`);
    }
    if ((num(rule.unitStepPrice) ?? 0) > 0 && (num(rule.unitStep) ?? 0) <= 0) {
      errors[`rules.${type}.unitStep`] = tr(`${TYPE_LABEL[type]} unit step price needs a unit step above 0.`, `${TYPE_LABEL_AR[type]}: سعر شريحة الوحدات يتطلب شريحة وحدات أكبر من 0.`);
    }
  }
  return errors;
}

export function planPayload(form: PlanForm): PlanPayload {
  const rules = {} as Record<PlanOrderType, PlanRulePayload>;
  for (const type of PLAN_ORDER_TYPES) {
    const r = {} as PlanRulePayload;
    for (const key of RULE_KEYS) r[key] = Number(form.rules[type][key].trim() || '0');
    rules[type] = r;
  }
  return {
    cycleLengthDays: Number(form.cycleLengthDays.trim()),
    fixedSubscriptionFee: Number(form.fixedSubscriptionFee.trim() || '0'),
    codFeePercent: Number(form.codFeePercent.trim() || '0'),
    rules,
  };
}

/** True when the prices differ (a change asks for a settlement, FIN-0068). */
export function planPricesChanged(a: PlanForm, b: PlanForm): boolean {
  return JSON.stringify(planPayload(a)) !== JSON.stringify(planPayload(b));
}

/** What a person who cannot see the prices may save: the prices are left out, so they stay as they are. */
export function planPayloadWithoutPrices(form: PlanForm): Pick<PlanPayload, 'cycleLengthDays' | 'codFeePercent'> {
  const { cycleLengthDays, codFeePercent } = planPayload(form);
  return { cycleLengthDays, codFeePercent };
}

export const priceHiddenText = () => tr('Super admin only', 'لمدير النظام فقط');

/** One-line summary of a rule for lists and the client billing page. */
export function describeRule(rule: Partial<Record<RuleKey, number | string | null>> | null | undefined): string {
  if (!rule) return tr('Not set', 'غير محددة');
  if (rule.basePrice === null) return priceHiddenText();
  const n = (k: RuleKey) => Number(rule[k] ?? 0);
  const parts = [tr(`$${n('basePrice').toFixed(2)} up to ${n('baseWeightKg')} kg / ${n('baseUnits')} units`, `$${n('basePrice').toFixed(2)} حتى ${n('baseWeightKg')} كغ / ${n('baseUnits')} وحدة`)];
  if (n('weightStepKg') > 0 && n('weightStepPrice') > 0) {
    parts.push(tr(`+$${n('weightStepPrice').toFixed(2)} per started ${n('weightStepKg')} kg`, `+$${n('weightStepPrice').toFixed(2)} لكل ${n('weightStepKg')} كغ تبدأ`));
  }
  if (n('unitStep') > 0 && n('unitStepPrice') > 0) {
    parts.push(tr(`+$${n('unitStepPrice').toFixed(2)} per started ${n('unitStep')} units`, `+$${n('unitStepPrice').toFixed(2)} لكل ${n('unitStep')} وحدة تبدأ`));
  }
  return parts.join(', ');
}

export const PLAN_CHANGE_WARNING_EN =
  'Changing the plan now creates a settlement with the items already eligible under the old plan. ' +
  'Orders that already left the warehouse keep the old price; orders still in progress follow the new plan ' +
  'and are settled in the next settlement. The current cycle keeps its subscription; the new subscription ' +
  'starts with the next cycle.';

export const PLAN_CHANGE_WARNING_AR =
  'تغيير الخطة الآن يُنشئ تسوية بالعناصر المستحقة حسب الخطة القديمة. ' +
  'الطلبات التي غادرت المستودع تحتفظ بالسعر القديم، والطلبات قيد التنفيذ تتبع الخطة الجديدة وتُسوّى في التسوية التالية. ' +
  'الدورة الحالية تحتفظ باشتراكها، والاشتراك الجديد يبدأ مع الدورة التالية.';
