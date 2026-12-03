/**
 * Milestone 8 (FIN-0144): the client billing page shows the plan's rates, cycle, next billing date
 * and usage. Read only; never carrier cost.
 */
export const PLAN_ORDER_TYPES = ['inbound', 'outbound', 'oms'] as const;
export type PlanOrderType = (typeof PLAN_ORDER_TYPES)[number];

export type ClientPlanRule = Partial<
  Record<
    'baseWeightKg' | 'baseUnits' | 'basePrice' | 'weightStepKg' | 'weightStepPrice' | 'unitStep' | 'unitStepPrice',
    string | number
  >
>;

export type ClientUsageRow = {
  type: PlanOrderType;
  orders: number;
  units: string;
  weightKg: string;
  fulfillmentFees: string;
};

export const ORDER_TYPE_LABEL: Record<PlanOrderType, { en: string; ar: string }> = {
  inbound: { en: 'Inbound orders', ar: 'طلبات الوارد' },
  outbound: { en: 'Outbound orders', ar: 'طلبات الصادر' },
  oms: { en: 'OMS orders', ar: 'طلبات OMS' },
};

const money = (v: number) => `$${v.toFixed(2)}`;

/** One sentence per order type, e.g. "$2.00 up to 5 kg and 3 units; +$1.00 per started 5 kg". */
export function describeClientRule(rule: ClientPlanRule | null | undefined, isArabic = false): string {
  if (!rule) return isArabic ? 'غير محدد' : 'Not set';
  const n = (k: keyof ClientPlanRule) => Number(rule[k] ?? 0);
  const parts = isArabic
    ? [`${money(n('basePrice'))} حتى ${n('baseWeightKg')} كغ و${n('baseUnits')} وحدات`]
    : [`${money(n('basePrice'))} up to ${n('baseWeightKg')} kg and ${n('baseUnits')} units`];
  if (n('weightStepKg') > 0 && n('weightStepPrice') > 0) {
    parts.push(
      isArabic
        ? `+${money(n('weightStepPrice'))} لكل ${n('weightStepKg')} كغ إضافية (أو جزء منها)`
        : `+${money(n('weightStepPrice'))} per started ${n('weightStepKg')} kg`,
    );
  }
  if (n('unitStep') > 0 && n('unitStepPrice') > 0) {
    parts.push(
      isArabic
        ? `+${money(n('unitStepPrice'))} لكل ${n('unitStep')} وحدات إضافية (أو جزء منها)`
        : `+${money(n('unitStepPrice'))} per started ${n('unitStep')} units`,
    );
  }
  return parts.join('; ');
}

export function usageTotalFees(rows: ClientUsageRow[] | null | undefined): string {
  return (rows ?? []).reduce((s, r) => s + Number(r.fulfillmentFees || 0), 0).toFixed(2);
}
