import { ForbiddenException } from '@nestjs/common';

import { hidesMoney, isMoneyKey } from '../../../common/auth/fixed-roles';
import { REPORTING_ENTITIES } from './reporting-schema.allowlist';
import type { ReportingEntityDef, ReportingQuerySpec } from './reporting-schema.allowlist';

/** M1-06 (D-136 f): entities that are money only. Money-hidden roles cannot report on them at all. */
export const MONEY_REPORTING_ENTITIES = new Set([
  'cod_records',
  'invoices',
  'settlements',
  // AI assistant PR 1: carrier costs, shipping fee rates and billing plans are money tables too.
  'carrier_costs',
  'shipping_fee_rates',
  'billing_plans',
]);

export const MONEY_REPORT_MESSAGE =
  'Your role cannot report on money values. / لا يسمح دورك بإعداد تقارير عن المبالغ المالية.';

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
 * the entity without its money fields (so rows, charts and files never carry them). Other roles get
 * the entity unchanged.
 */
export function entityDefForRole(
  role: string | undefined,
  spec: ReportingQuerySpec,
  entityDef: ReportingEntityDef,
): ReportingEntityDef {
  if (!hidesMoney(role)) return entityDef;
  if (MONEY_REPORTING_ENTITIES.has(spec.entity)) throw new ForbiddenException(MONEY_REPORT_MESSAGE);
  const money = new Set(moneyFieldKeys(entityDef));
  if (money.size === 0) return entityDef;
  const named = [
    ...(spec.fields ?? []),
    ...(spec.filters ?? []).map((f) => f.field),
    ...(spec.groupBy ?? []),
    ...(spec.aggregations ?? []).map((a) => a.field),
    ...(spec.orderBy ?? []).map((o) => o.field),
    spec.dateRange?.field ?? '',
  ];
  if (named.some((f) => money.has(f))) throw new ForbiddenException(MONEY_REPORT_MESSAGE);
  const fields = Object.fromEntries(Object.entries(entityDef.fields).filter(([k]) => !money.has(k)));
  return { ...entityDef, fields } as ReportingEntityDef;
}

/** The entities a role may use, each without the fields that role may not see (money-hidden roles get no money). */
export function reportingEntitiesForRole(role: string | undefined): ReportingEntityDef[] {
  return Object.values(REPORTING_ENTITIES)
    .filter((e) => reportingEntityVisible(role, e.entity))
    .map((e) => {
      if (!hidesMoney(role)) return e;
      const money = new Set(moneyFieldKeys(e));
      return { ...e, fields: Object.fromEntries(Object.entries(e.fields).filter(([k]) => !money.has(k))) } as ReportingEntityDef;
    });
}

/**
 * Carrier costs are the only amounts that can be SYP or USD. When a query sums such a field, the currency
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
