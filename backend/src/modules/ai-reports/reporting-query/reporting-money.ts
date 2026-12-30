import { ForbiddenException } from '@nestjs/common';

import { hidesMoney, isMoneyKey } from '../../../common/auth/fixed-roles';
import { OLD_LIRA } from '../../../common/money/currency-totals';
import { canSeeDollars } from '../../../common/money/money-settings';
import { shownText } from './reporting-currency';
import { REPORTING_ENTITIES } from './reporting-schema.allowlist';
import type { ReportingEntityDef, ReportingQuerySpec } from './reporting-schema.allowlist';

/** M1-06 (D-136 f): entities that are money only. Money-hidden roles cannot report on them at all. */
export const MONEY_REPORTING_ENTITIES = new Set([
  'cod_records',
  'invoices',
  'settlements',
  'settlement_lines',
  // AI assistant PR 1: carrier costs, shipping fee rates and billing plans are money tables too.
  'carrier_costs',
  'shipping_fee_rates',
  'billing_plans',
]);

export const MONEY_REPORT_MESSAGE =
  'Your role cannot report on money values. / لا يسمح دورك بإعداد تقارير عن المبالغ المالية.';

export const DOLLARS_REPORT_MESSAGE =
  'Only a super admin sees dollar prices, carrier cost and profit of SYP orders. / أسعار الدولار وتكلفة الناقل والربح لطلبات الليرة السورية يراها مدير النظام فقط.';
/** Said beside an answer whose dollar figures leave SYP orders out. */
export const DOLLAR_ORDERS_NOTE = 'The dollar figures cover USD orders only: those of SYP orders are for a super admin.';

/** Said beside COD totals that were split by status. */
export const COD_STATUS_NOTE = 'COD status: pending = on the way, available = collected, not paid to the client yet, settled = paid to the client. Answer with the status that was asked for.';
/** Said beside an answer that has old lira in it: the assistant once added it to the new lira. */
export const OLD_LIRA_NOTE = `"${OLD_LIRA}" is the old lira, another currency than SYP: give it as its own amount, never add it to SYP.`;

/** Every field a query names, wherever it does. */
export const namedFields = (spec: ReportingQuerySpec): string[] => [
  ...(spec.fields ?? []),
  ...(spec.filters ?? []).map((f) => f.field),
  ...(spec.groupBy ?? []),
  ...(spec.aggregations ?? []).map((a) => a.field),
  ...(spec.orderBy ?? []).map((o) => o.field),
  spec.dateRange?.field ?? '',
];

const without = (entityDef: ReportingEntityDef, keys: ReadonlySet<string>): ReportingEntityDef =>
  keys.size === 0 ? entityDef : { ...entityDef, fields: Object.fromEntries(Object.entries(entityDef.fields).filter(([k]) => !keys.has(k))) };

/** D-184: the entity without `keys`; a query that names one of them is refused. */
export function refuseFields(spec: ReportingQuerySpec, entityDef: ReportingEntityDef, keys: string[]): ReportingEntityDef {
  if (namedFields(spec).some((f) => keys.includes(f))) throw new ForbiddenException(DOLLARS_REPORT_MESSAGE);
  return without(entityDef, new Set(keys));
}

/** True when the query wants SYP orders only. */
const liraOnly = (spec: ReportingQuerySpec, entityDef: ReportingEntityDef): boolean =>
  (spec.filters ?? []).some(
    (f) =>
      (f.op === 'eq' || f.op === 'in') &&
      entityDef.fields[f.field]?.currency === 'order' &&
      (Array.isArray(f.value) ? f.value : [f.value]).every((v) => shownText(v) === 'SYP'),
  );

/** The money field keys of an entity (same field-name rule as the API response filter). */
export function moneyFieldKeys(entityDef: ReportingEntityDef): string[] {
  const holder = entityDef.fields as unknown as Record<string, unknown>;
  return Object.keys(entityDef.fields).filter((k) => isMoneyKey(k, holder));
}

/** True when the role may see this entity in AI reports. */
export function reportingEntityVisible(role: string | undefined, entity: string): boolean {
  return !(hidesMoney(role) && MONEY_REPORTING_ENTITIES.has(entity));
}

/**
 * For a money-hidden role: refuses money entities and any query that names a money field, and returns
 * the entity without its money fields (so rows, charts and files never carry them). Any role but a super
 * admin gets no dollar prices behind SYP lines, and asking for the dollars of SYP orders is refused (D-184).
 */
export function entityDefForRole(
  role: string | undefined,
  spec: ReportingQuerySpec,
  entityDef: ReportingEntityDef,
): ReportingEntityDef {
  if (!hidesMoney(role)) {
    if (canSeeDollars({ role })) return entityDef;
    const dollars = entityDef.dollarsBehindLira?.fields ?? [];
    if (liraOnly(spec, entityDef) && namedFields(spec).some((f) => dollars.includes(f))) throw new ForbiddenException(DOLLARS_REPORT_MESSAGE);
    return refuseFields(spec, entityDef, entityDef.superAdminFields ?? []);
  }
  if (MONEY_REPORTING_ENTITIES.has(spec.entity)) throw new ForbiddenException(MONEY_REPORT_MESSAGE);
  const money = new Set(moneyFieldKeys(entityDef));
  if (money.size === 0) return entityDef;
  if (namedFields(spec).some((f) => money.has(f))) throw new ForbiddenException(MONEY_REPORT_MESSAGE);
  return without(entityDef, money);
}

/** The entities a role may use, each without the fields that role may not see (money-hidden roles get no money). */
export function reportingEntitiesForRole(role: string | undefined): ReportingEntityDef[] {
  return Object.values(REPORTING_ENTITIES)
    .filter((e) => reportingEntityVisible(role, e.entity))
    .map((e) => without(e, new Set(hidesMoney(role) ? moneyFieldKeys(e) : canSeeDollars({ role }) ? [] : (e.superAdminFields ?? []))));
}

/**
 * COD, order amounts, settlement lines and carrier costs can be SYP or USD. When a query sums such a field, the currency
 * column is added to the grouping so SYP and USD are never added together.
 */
export function withCurrencySplit(spec: ReportingQuerySpec, entityDef: ReportingEntityDef): ReportingQuerySpec {
  const cur = entityDef.currencyField;
  const perCur = entityDef.perCurrencyFields ?? [];
  if (!cur || perCur.length === 0) return spec;
  const sumsPerCurrency = (spec.aggregations ?? []).some((a) => a.fn !== 'count' && perCur.includes(a.field));
  if (!sumsPerCurrency) return spec;
  const groupBy = spec.groupBy ?? [];
  if (groupBy.includes(cur)) return spec;
  return { ...spec, groupBy: [...groupBy, cur] };
}

/**
 * D-187: "how much COD is available?" was once answered with every COD, paid and cancelled ones too, because the assistant
 * left the status out. A sum that names no status gets one row per status, so the answer can only pick, not mix.
 */
export function withLiveSplit(spec: ReportingQuerySpec, entityDef: ReportingEntityDef): ReportingQuerySpec {
  const split = entityDef.liveSplitField;
  if (!split || !(spec.aggregations ?? []).some((a) => a.fn !== 'count')) return spec;
  if (spec.groupBy?.includes(split) || spec.filters?.some((f) => f.field === split)) return spec;
  return { ...spec, groupBy: [split, ...(spec.groupBy ?? [])] };
}
