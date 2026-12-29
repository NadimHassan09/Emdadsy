import type { ReactElement } from 'react';

import { TextField } from '../TextField';
import {
  PLAN_ORDER_TYPES,
  RULE_KEYS,
  RULE_LABELS,
  type PlanForm,
  type PlanFormErrors,
  type PlanOrderType,
  type RuleKey,
} from '../../lib/billing-plan-form';
import { isArabicUi } from '../../lib/ui-text';

const TYPE_TITLE: Record<PlanOrderType, { en: string; ar: string }> = {
  inbound: { en: 'Inbound orders', ar: 'طلبات الوارد' },
  outbound: { en: 'Outbound orders', ar: 'طلبات الصادر' },
  oms: { en: 'OMS orders', ar: 'طلبات OMS' },
};

type Props = {
  value: PlanForm;
  errors: PlanFormErrors;
  onChange: (next: PlanForm) => void;
  isArabic?: boolean;
  disabled?: boolean;
  /** D-182: this person does not get the dollar prices of the plan: no field for them, so nothing overwrites them. */
  pricesHidden?: boolean;
  /** Prefix for input names (two forms on one page stay distinct). */
  idPrefix?: string;
};

/**
 * FIN-0066: the redesigned plan form (company creation and plan edit). Subscription per cycle,
 * one fulfillment rule per order type and the COD % fee. No volume fees (D-022).
 */
export function PlanFields({ value, errors, onChange, isArabic = isArabicUi(), disabled, pricesHidden = false, idPrefix = 'plan' }: Props): ReactElement {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const setTop = (key: 'cycleLengthDays' | 'fixedSubscriptionFee' | 'codFeePercent', v: string) =>
    onChange({ ...value, [key]: v });
  const setRule = (type: PlanOrderType, key: RuleKey, v: string) =>
    onChange({ ...value, rules: { ...value.rules, [type]: { ...value.rules[type], [key]: v } } });

  return (
    <div className="space-y-4" data-testid="plan-fields">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {pricesHidden ? null : (
        <TextField
          label={t('Subscription per cycle (USD)', 'الاشتراك لكل دورة (دولار)')}
          name={`${idPrefix}.fixedSubscriptionFee`}
          inputMode="decimal"
          required
          value={value.fixedSubscriptionFee}
          error={errors.fixedSubscriptionFee}
          disabled={disabled}
          onChange={(e) => setTop('fixedSubscriptionFee', e.target.value)}
        />
        )}
        <TextField
          label={t('Cycle length (days)', 'طول الدورة (أيام)')}
          name={`${idPrefix}.cycleLengthDays`}
          inputMode="numeric"
          required
          value={value.cycleLengthDays}
          error={errors.cycleLengthDays}
          disabled={disabled}
          onChange={(e) => setTop('cycleLengthDays', e.target.value)}
        />
        <TextField
          label={t('COD fee (% of collected COD)', 'رسوم الدفع عند الاستلام (% من المبلغ المحصّل)')}
          name={`${idPrefix}.codFeePercent`}
          inputMode="decimal"
          required
          value={value.codFeePercent}
          error={errors.codFeePercent}
          disabled={disabled}
          onChange={(e) => setTop('codFeePercent', e.target.value)}
        />
      </div>
      {pricesHidden ? (
        <p className="text-xs text-text-muted" data-testid="plan-prices-hidden">
          {t('Only a super admin sees and changes the prices of this plan. They stay as they are when you save.', 'أسعار هذه الخطة يراها ويغيّرها مدير النظام فقط، وتبقى كما هي عند الحفظ.')}
        </p>
      ) : (
      <>
      <p className="text-xs text-text-muted">
        {t(
          'Each order type: the base price covers the base weight and units; every started weight step and every started unit step adds its price. Weight = product weight x quantity.',
          'لكل نوع طلب: السعر الأساسي يغطي الوزن والوحدات الأساسية، وكل شريحة وزن أو وحدات تبدأ تضيف سعرها. الوزن = وزن المنتج × الكمية.',
        )}
      </p>
      {PLAN_ORDER_TYPES.map((type) => (
        <fieldset key={type} className="rounded-lg border border-border-subtle p-3" data-testid={`plan-rule-${type}`}>
          <legend className="px-1 text-sm font-semibold text-text-strong">{t(TYPE_TITLE[type].en, TYPE_TITLE[type].ar)}</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {RULE_KEYS.map((key) => (
              <TextField
                key={key}
                label={t(RULE_LABELS[key].en, RULE_LABELS[key].ar)}
                name={`${idPrefix}.rules.${type}.${key}`}
                inputMode={RULE_LABELS[key].integer ? 'numeric' : 'decimal'}
                value={value.rules[type][key]}
                error={errors[`rules.${type}.${key}`]}
                disabled={disabled}
                onChange={(e) => setRule(type, key, e.target.value)}
              />
            ))}
          </div>
        </fieldset>
      ))}
      </>
      )}
    </div>
  );
}
