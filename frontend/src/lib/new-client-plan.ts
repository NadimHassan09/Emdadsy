/** Billing plan entered together with a new client. Every client needs one; all-zero rates are allowed. */
export type NewClientPlanForm = {
  cycleLengthDays: string;
  fixedSubscriptionFee: string;
  omsOrderFee: string;
  codFeePercent: string;
  inboundOrderFee: string;
  outboundOrderFee: string;
};

export type NewClientPlanPayload = {
  cycleLengthDays: number;
  fixedSubscriptionFee: number;
  omsOrderFee: number;
  codFeePercent: number;
  inboundOrderFee: number;
  outboundOrderFee: number;
};

export type NewClientPlanErrors = Partial<Record<keyof NewClientPlanForm, string>>;

export const EMPTY_NEW_CLIENT_PLAN: NewClientPlanForm = {
  cycleLengthDays: '30',
  fixedSubscriptionFee: '0',
  omsOrderFee: '0',
  codFeePercent: '0',
  inboundOrderFee: '0',
  outboundOrderFee: '0',
};

const MONEY = /^\d+(\.\d{1,2})?$/;

export function validateNewClientPlan(
  form: NewClientPlanForm,
  t: (en: string, ar: string) => string,
): NewClientPlanErrors {
  const errors: NewClientPlanErrors = {};
  const days = form.cycleLengthDays.trim();
  if (!/^\d+$/.test(days) || Number(days) < 1) {
    errors.cycleLengthDays = t('Enter a whole number of days, at least 1.', 'أدخل عدد أيام صحيحاً، 1 على الأقل.');
  }
  const moneyFields: Array<keyof NewClientPlanForm> = [
    'fixedSubscriptionFee',
    'omsOrderFee',
    'inboundOrderFee',
    'outboundOrderFee',
  ];
  for (const field of moneyFields) {
    if (!MONEY.test(form[field].trim())) {
      errors[field] = t('Enter 0 or more, with at most 2 decimals.', 'أدخل 0 أو أكثر، بخانتين عشريتين كحد أقصى.');
    }
  }
  const cod = form.codFeePercent.trim();
  if (!MONEY.test(cod) || Number(cod) > 100) {
    errors.codFeePercent = t('Enter a percent from 0 to 100.', 'أدخل نسبة من 0 إلى 100.');
  }
  return errors;
}

export function toNewClientPlanPayload(form: NewClientPlanForm): NewClientPlanPayload {
  return {
    cycleLengthDays: Number(form.cycleLengthDays.trim()),
    fixedSubscriptionFee: Number(form.fixedSubscriptionFee.trim()),
    omsOrderFee: Number(form.omsOrderFee.trim()),
    codFeePercent: Number(form.codFeePercent.trim()),
    inboundOrderFee: Number(form.inboundOrderFee.trim()),
    outboundOrderFee: Number(form.outboundOrderFee.trim()),
  };
}
