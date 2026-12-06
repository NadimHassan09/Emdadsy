import { ForbiddenException } from '@nestjs/common';

import { hidesMoney, isMoneyKey } from '../../../common/auth/fixed-roles';
import type { ReportingEntityDef, ReportingQuerySpec } from './reporting-schema.allowlist';

/** M1-06 (D-136 f): entities that are money only. Money-hidden roles cannot report on them at all. */
export const MONEY_REPORTING_ENTITIES = new Set(['cod_records', 'invoices', 'settlements']);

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
