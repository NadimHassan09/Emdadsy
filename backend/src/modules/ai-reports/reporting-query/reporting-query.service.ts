import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { CompanyAccessService } from '../../../common/company-access/company-access.service';
import { readCompanyIdFilter } from '../../../common/auth/company-read-scope';
import { AuthPrincipal } from '../../../common/auth/current-user.types';
import { OLD_LIRA } from '../../../common/money/currency-totals';
import { canSeeDollars, currentOrderCurrency } from '../../../common/money/money-settings';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { withTenantRls } from '../../../common/prisma/tenant-rls';
import {
  LIVE_DEFAULT_FIELDS,
  LIVE_DEFAULT_ROWS,
  LIVE_EXTRA_FIELDS,
  LIVE_MAX_ROWS,
  LIVE_MAX_SCAN_ROWS,
  LiveFilter,
  filterToWhere,
  isForbiddenLiveField,
  liveExtrasFor,
  liveFieldsFor,
  nest,
  orderToPrisma,
  resolveLeaf,
  selectWithExtras,
} from './live-data';
import { shownCurrency, shownText } from './reporting-currency';
import { COD_STATUS_NOTE, DOLLAR_ORDERS_NOTE, OLD_LIRA_NOTE, entityDefForRole, namedFields, refuseFields, withCurrencySplit, withLiveSplit } from './reporting-money';
import {
  ReportingEntityDef,
  ReportingQuerySpec,
  validateReportingQuerySpec,
} from './reporting-schema.allowlist';

export interface ReportingColumn {
  key: string;
  label: string;
  type: 'string' | 'number' | 'date' | 'boolean';
}

export interface ReportingQueryResult {
  entity: string;
  entityLabel: string;
  columns: ReportingColumn[];
  rows: Array<Record<string, string | number | boolean | null>>;
  totalMatched: number;
  truncated: boolean;
  summaryStats: Array<{ label: string; value: string | number }>;
  /** Entities with more than one currency: the currency column and the number columns that are split per currency. */
  currencyColumn?: string;
  perCurrencyColumns?: string[];
}

const MAX_SCAN_ROWS = 5_000;

export interface LiveQueryResult {
  entity: string;
  entityLabel: string;
  /** Exact number of matching records (grouped: the records that were grouped). */
  total: number;
  returned: number;
  truncated: boolean;
  grouped: boolean;
  groups?: number;
  columns: Array<{ key: string; label: string }>;
  rows: Array<Record<string, string | number | boolean | null>>;
  /** What the answer leaves out for this person. */
  note?: string;
}

function readPath(rec: Record<string, unknown>, path: string[]): string | number | boolean | null {
  let cur: unknown = rec;
  for (const seg of path) {
    if (cur == null || typeof cur !== 'object') return null;
    cur = (cur as Record<string, unknown>)[seg];
  }
  if (cur == null) return null;
  if (cur instanceof Date) return cur.toISOString();
  if (typeof cur === 'string') return cur.slice(0, 200);
  if (typeof cur === 'number' || typeof cur === 'boolean') return cur;
  return String(cur).slice(0, 200);
}
const QUERY_TIMEOUT_MS = 10_000;

function extractValue(record: Record<string, unknown>, fieldKey: string, def: ReportingEntityDef): unknown {
  const fDef = def.fields[fieldKey];
  if (!fDef) return null;
  if (fDef.constant) return fDef.constant;
  if (fDef.currency) return shownCurrency(fDef.currency, readPath(record, fDef.relationPath ?? [fieldKey]) as string | null);
  let cur: unknown = record;
  if (fDef.relationPath) {
    for (const seg of fDef.relationPath) {
      if (cur == null || typeof cur !== 'object') return null;
      cur = (cur as Record<string, unknown>)[seg];
    }
  } else {
    cur = record[fieldKey];
  }

  if (cur == null) return null;
  if (fDef.plusRows) {
    const [rows, amount] = fDef.plusRows;
    const added = (record[rows] ?? []) as Array<Record<string, Prisma.Decimal.Value>>;
    return added.reduce((sum, r) => sum.plus(r[amount]), new Prisma.Decimal(cur as Prisma.Decimal.Value)).toNumber();
  }
  if (cur instanceof Date) return cur.toISOString();
  if (typeof cur === 'object' && 'toNumber' in cur && typeof (cur as Prisma.Decimal).toNumber === 'function') {
    return (cur as Prisma.Decimal).toNumber();
  }
  if (typeof cur === 'bigint') return Number(cur);
  if (typeof cur === 'string') return cur.slice(0, 200);
  if (typeof cur === 'number' || typeof cur === 'boolean') return cur;
  return String(cur).slice(0, 200);
}

function toComparableDate(val: unknown): number | null {
  if (val == null) return null;
  const t = new Date(String(val)).getTime();
  return Number.isFinite(t) ? t : null;
}

function matchesFilter(
  val: unknown,
  op: NonNullable<ReportingQuerySpec['filters']>[number]['op'],
  expected: unknown,
  fieldType: string,
): boolean {
  if (op === 'eq') {
    if (fieldType === 'number') return Number(val) === Number(expected);
    return String(val ?? '').toLowerCase() === String(expected ?? '').toLowerCase();
  }
  if (op === 'neq') {
    if (fieldType === 'number') return Number(val) !== Number(expected);
    return String(val ?? '').toLowerCase() !== String(expected ?? '').toLowerCase();
  }
  if (op === 'in') {
    const arr = Array.isArray(expected) ? expected : [expected];
    const sVal = String(val ?? '').toLowerCase();
    return arr.some((item) => String(item).toLowerCase() === sVal);
  }
  if (op === 'contains') {
    return String(val ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
  }
  if (fieldType === 'date') {
    const a = toComparableDate(val);
    const b = toComparableDate(expected);
    if (a == null || b == null) return false;
    if (op === 'gte') return a >= b;
    if (op === 'lte') return a <= b;
    if (op === 'gt') return a > b;
    if (op === 'lt') return a < b;
  }
  if (val == null) return false;
  const a = Number(val);
  const b = Number(expected);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  if (op === 'gte') return a >= b;
  if (op === 'lte') return a <= b;
  if (op === 'gt') return a > b;
  if (op === 'lt') return a < b;
  return false;
}

type FlatRow = Record<string, string | number | boolean | null>;

/** What this person may not read on SYP orders; `leftOut` turns true when a row had some of it. */
type HiddenDollars = { fields: string[]; orderCurrency: string[]; leftOut: boolean };
const hiddenDollars = (user: AuthPrincipal, def: ReportingEntityDef): HiddenDollars => ({
  ...(canSeeDollars(user) || !def.dollarsBehindLira ? { fields: [], orderCurrency: [] } : def.dollarsBehindLira),
  leftOut: false,
});

function flatRow(rec: Record<string, unknown>, keys: string[], def: ReportingEntityDef, dollars: HiddenDollars): FlatRow {
  const out: FlatRow = {};
  for (const k of keys) out[k] = extractValue(rec, k, def) as FlatRow[string];
  if (dollars.fields.length === 0 || readPath(rec, dollars.orderCurrency) !== 'SYP_NEW') return out;
  for (const f of dollars.fields) if (f in out) out[f] = null;
  dollars.leftOut = true;
  return out;
}

/** Compares two rows by the fields of an order; empty values come last. */
const byOrder = (order: Array<{ field: string; dir?: 'asc' | 'desc' }>) => (a: FlatRow, b: FlatRow): number => {
  for (const { field, dir } of order) {
    const [av, bv] = [a[field], b[field]];
    if (av === bv) continue;
    if (av == null) return 1;
    if (bv == null) return -1;
    const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
    if (cmp !== 0) return dir === 'asc' ? cmp : -cmp;
  }
  return 0;
};

/** The notes that belong to a live answer, in one text. */
const noteOf = (rows: FlatRow[], notes: Array<string | false>): { note?: string } => {
  const said = [...notes, rows.some((r) => Object.values(r).includes(OLD_LIRA)) && OLD_LIRA_NOTE].filter(Boolean);
  return said.length ? { note: said.join(' ') } : {};
};

const resultUses = (spec: ReportingQuerySpec, columns: ReportingColumn[], fields: string[]): boolean =>
  fields.some((f) => namedFields(spec).includes(f) || columns.some((c) => c.key === f));

function notLira(prismaModel: string, path: string[]): Record<string, unknown> {
  const other = nest(path, { not: 'SYP_NEW' });
  return resolveLeaf(prismaModel, path)?.isRequired ? other : { OR: [other, nest(path, null)] };
}

/** Groups flattened rows and computes the aggregations (count, sum, avg, min, max). */
export function groupAndAggregate(
  flattened: FlatRow[],
  spec: ReportingQuerySpec,
  entityDef: ReportingEntityDef,
): { columns: ReportingColumn[]; rows: FlatRow[] } {
  let resultColumns: ReportingColumn[] = [];
  let resultRows: FlatRow[] = [];
  const groupKeys = spec.groupBy ?? [];
  const aggs = spec.aggregations?.length
    ? spec.aggregations
    : [{ fn: 'count' as const, field: '*', as: 'count' }];

  const buckets = new Map<string, Array<Record<string, string | number | boolean | null>>>();
  for (const row of flattened) {
    const keyParts = groupKeys.map((gk) => {
      const v = row[gk];
      // Normalize ISO dates to YYYY-MM-DD when grouping by date
      if (entityDef.fields[gk]?.type === 'date' && typeof v === 'string' && v.length >= 10) {
        return v.slice(0, 10);
      }
      return v == null || v === '' ? '—' : String(v);
    });
    const bucketKey = keyParts.join('\u0000');
    const list = buckets.get(bucketKey);
    if (list) list.push(row);
    else buckets.set(bucketKey, [row]);
  }

  resultColumns = [
    ...groupKeys.map((gk) => ({
      key: gk,
      label: entityDef.fields[gk].label,
      type: (entityDef.fields[gk].type === 'uuid' ? 'string' : entityDef.fields[gk].type) as ReportingColumn['type'],
    })),
    ...aggs.map((a) => ({
      key: a.as,
      label: a.as.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      type: 'number' as const,
    })),
  ];

  resultRows = Array.from(buckets.entries()).map(([bucketKey, items]) => {
    const row: Record<string, string | number | boolean | null> = {};
    const keyParts = bucketKey.split('\u0000');
    groupKeys.forEach((gk, idx) => {
      row[gk] = keyParts[idx] ?? '—';
    });

    for (const agg of aggs) {
      if (agg.fn === 'count') {
        row[agg.as] =
          agg.field === '*'
            ? items.length
            : items.filter((it) => it[agg.field] != null && it[agg.field] !== '').length;
      } else {
        const nums = items
          .map((it) => it[agg.field])
          .filter((v) => v != null && v !== '')
          .map(Number)
          .filter((n) => Number.isFinite(n));
        if (nums.length === 0) {
          row[agg.as] = null;
        } else if (agg.fn === 'sum') {
          row[agg.as] = Number(nums.reduce((s, n) => s + n, 0).toFixed(2));
        } else if (agg.fn === 'avg') {
          row[agg.as] = Number((nums.reduce((s, n) => s + n, 0) / nums.length).toFixed(2));
        } else if (agg.fn === 'min') {
          row[agg.as] = Math.min(...nums);
        } else if (agg.fn === 'max') {
          row[agg.as] = Math.max(...nums);
        }
      }
    }
    return row;
  });
  return { columns: resultColumns, rows: resultRows };
}

/**
 * Controlled, read-only Reporting API gateway.
 * - Strictly validates every query against the positive entity/field allowlist.
 * - Enforces tenant isolation (CompanyAccessService + PostgreSQL RLS).
 * - Executes inside SET LOCAL TRANSACTION READ ONLY + 10s statement_timeout.
 * - Aggregates and minimizes data in the backend before any LLM ever sees it.
 */
@Injectable()
export class ReportingQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
  ) {}

  async execute(
    user: AuthPrincipal,
    rawSpec: unknown,
    runtimeOverrides?: {
      companyId?: string;
      warehouseId?: string;
      dateFrom?: string;
      dateTo?: string;
    },
  ): Promise<ReportingQueryResult> {
    const validated = validateReportingQuerySpec(rawSpec);
    // M1-06 (D-136 f): money-hidden roles get no money entity and no money field.
    const entityDef = await this.entityFor(user, validated.spec, validated.entityDef);
    // Sums are split per currency (SYP and USD are never added together).
    const spec = withCurrencySplit(validated.spec, entityDef);

    const where = this.scopedWhere(user, entityDef, spec, runtimeOverrides);

    // 3. Execute read-only query inside PostgreSQL RLS + READ ONLY transaction + timeout
    const rawRows = await withTenantRls(this.prisma, user, async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL TRANSACTION READ ONLY');
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${QUERY_TIMEOUT_MS}'`);

      const delegate = (tx as unknown as Record<string, { findMany: (args: unknown) => Promise<unknown[]> }>)[
        entityDef.prismaModel
      ];
      if (!delegate || typeof delegate.findMany !== 'function') {
        throw new BadRequestException(`Reporting model "${entityDef.prismaModel}" is unavailable.`);
      }

      return delegate.findMany({
        where,
        select: entityDef.prismaSelect,
        take: MAX_SCAN_ROWS + 1,
      }) as Promise<Array<Record<string, unknown>>>;
    });

    const scanTruncated = rawRows.length > MAX_SCAN_ROWS;
    const boundedRaw = scanTruncated ? rawRows.slice(0, MAX_SCAN_ROWS) : rawRows;

    // 4. Flatten strictly to allowlisted fields & apply remaining filters
    const allKeys = Object.keys(entityDef.fields);
    const dollars = hiddenDollars(user, entityDef);
    let flattened = boundedRaw.map((rec) => flatRow(rec, allKeys, entityDef, dollars));

    if (spec.filters && spec.filters.length > 0) {
      flattened = flattened.filter((row) =>
        spec.filters!.every((flt) =>
          matchesFilter(
            row[flt.field],
            flt.op,
            entityDef.fields[flt.field].currency ? (Array.isArray(flt.value) ? flt.value.map(shownText) : shownText(flt.value)) : flt.value,
            entityDef.fields[flt.field].type,
          ),
        ),
      );
    }

    const totalMatched = flattened.length;

    // 5. Group & aggregate OR return projected tabular rows
    const hasGrouping = Boolean(spec.groupBy?.length) || Boolean(spec.aggregations?.length);
    let resultColumns: ReportingColumn[] = [];
    let resultRows: Array<Record<string, string | number | boolean | null>> = [];

    if (hasGrouping) {
      ({ columns: resultColumns, rows: resultRows } = groupAndAggregate(flattened, spec, entityDef));
    } else {
      let selected =
        spec.fields && spec.fields.length > 0
          ? spec.fields
          : Object.keys(entityDef.fields).filter((k) => k !== 'id' && !k.endsWith('Id')).slice(0, 10);
      const curField = entityDef.currencyField;
      if (
        curField &&
        entityDef.fields[curField] &&
        selected.some((k) => entityDef.perCurrencyFields?.includes(k)) &&
        !selected.includes(curField)
      ) {
        selected = [...selected, curField];
      }

      resultColumns = selected.map((k) => ({
        key: k,
        label: entityDef.fields[k].label,
        type: (entityDef.fields[k].type === 'uuid' ? 'string' : entityDef.fields[k].type) as ReportingColumn['type'],
      }));

      resultRows = flattened.map((row) => {
        const projected: Record<string, string | number | boolean | null> = {};
        for (const k of selected) {
          const val = row[k];
          projected[k] =
            entityDef.fields[k].type === 'date' && typeof val === 'string' && val.length >= 10
              ? val.slice(0, 10)
              : val;
        }
        return projected;
      });
    }

    // 6. Apply ordering
    if (spec.orderBy && spec.orderBy.length > 0) {
      resultRows.sort(byOrder(spec.orderBy));
    }

    const rowTruncated = resultRows.length > spec.limit;
    const finalRows = resultRows.slice(0, spec.limit);

    // 7. Compute high-level summary stats from real data
    const summaryStats: Array<{ label: string; value: string | number }> = [
      { label: 'Records Analyzed', value: totalMatched },
      { label: 'Result Rows', value: finalRows.length },
    ];
    const curField = entityDef.currencyField;
    const currencyColumn = curField && resultColumns.some((c) => c.key === curField) ? curField : undefined;
    // Columns holding amounts in that currency: a plain field, or an alias of an aggregation over one.
    const perCurrencyColumns = new Set<string>();
    if (currencyColumn) {
      for (const f of entityDef.perCurrencyFields ?? []) perCurrencyColumns.add(f);
      for (const a of spec.aggregations ?? []) {
        if (a.fn !== 'count' && entityDef.perCurrencyFields?.includes(a.field)) perCurrencyColumns.add(a.as);
      }
    }
    for (const col of resultColumns) {
      if (col.type !== 'number' || finalRows.length === 0) continue;
      if (currencyColumn && perCurrencyColumns.has(col.key)) {
        const byCurrency = new Map<string, number>();
        for (const r of finalRows) {
          const c = String(r[currencyColumn] ?? '—') || '—';
          byCurrency.set(c, (byCurrency.get(c) ?? 0) + (Number(r[col.key]) || 0));
        }
        for (const [c, sum] of byCurrency) {
          if (summaryStats.length < 10) summaryStats.push({ label: `Total ${col.label} (${c})`, value: Number(sum.toFixed(2)) });
        }
      } else if (summaryStats.length < 5) {
        const sum = finalRows.reduce((acc, r) => acc + (Number(r[col.key]) || 0), 0);
        summaryStats.push({ label: `Total ${col.label}`, value: Number(sum.toFixed(2)) });
      }
    }

    if (dollars.leftOut && resultUses(spec, resultColumns, dollars.fields)) summaryStats.push({ label: 'Dollar figures', value: 'USD orders only' });

    return {
      entity: entityDef.entity,
      entityLabel: entityDef.label,
      columns: resultColumns,
      rows: finalRows,
      totalMatched,
      truncated: scanTruncated || rowTruncated,
      summaryStats,
      ...(currencyColumn ? { currencyColumn, perCurrencyColumns: [...perCurrencyColumns] } : {}),
    };
  }

  /**
   * Live data for the AI assistant chat (owner 2026-12-11). Read only, same tenant, RLS and money rules
   * as reports, but: filters and sorting run in SQL, newest first by default, the total is an exact
   * count, few rows come back, and (when `allowContact`) recipient name, phone and address may be shown.
   * Emails, passwords and secrets are never readable.
   */
  async executeLive(user: AuthPrincipal, raw: unknown, opts: { allowContact: boolean }): Promise<LiveQueryResult> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new BadRequestException('The data request must be a JSON object.');
    }
    const req = raw as Record<string, unknown>;
    const entity = typeof req.entity === 'string' ? req.entity : '';
    const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
    const reqFields = list<string>(req.fields).filter((x) => typeof x === 'string');
    const reqFilters = list<LiveFilter>(req.filters);
    const reqOrder = list<{ field: string; dir?: 'asc' | 'desc' }>(req.orderBy);
    const dateRange = req.dateRange as { field?: string } | undefined;

    const named = [
      ...reqFields,
      ...reqFilters.map((x) => x?.field),
      ...list<string>(req.groupBy),
      ...list<{ field: string }>(req.aggregations).map((a) => a?.field),
      ...reqOrder.map((o) => o?.field),
      dateRange?.field ?? '',
    ].filter((x): x is string => typeof x === 'string' && x.length > 0);
    const forbidden = named.find((n) => isForbiddenLiveField(n));
    if (forbidden) throw new BadRequestException(`"${forbidden}" is not available to the assistant.`);

    const allExtras = LIVE_EXTRA_FIELDS[entity] ?? {};
    const extras = liveExtrasFor(entity, opts.allowContact);
    const refusedContact = named.find((n) => allExtras[n] && !extras[n]);
    if (refusedContact) throw new BadRequestException(`"${refusedContact}" (recipient contact) is not available here.`);
    const isExtra = (k: string) => Boolean(extras[k]);
    const groupedReq = list(req.groupBy).length > 0 || list(req.aggregations).length > 0;
    if (groupedReq && named.some((n) => isExtra(n) && !reqFilters.some((x) => x?.field === n))) {
      throw new BadRequestException('Recipient and tracking fields can be shown or filtered, not grouped or summed.');
    }

    // Validate everything except the chat-only extras with the report validator (allowlist, operators, sizes).
    const limit = Math.min(Math.max(Number(req.limit) || LIVE_DEFAULT_ROWS, 1), LIVE_MAX_ROWS);
    const forValidation: Record<string, unknown> = {
      entity,
      ...(reqFields.filter((k) => !isExtra(k)).length ? { fields: reqFields.filter((k) => !isExtra(k)) } : {}),
      ...(reqFilters.filter((x) => !isExtra(x?.field)).length ? { filters: reqFilters.filter((x) => !isExtra(x?.field)) } : {}),
      ...(req.dateRange ? { dateRange: req.dateRange } : {}),
      ...(req.groupBy ? { groupBy: req.groupBy } : {}),
      ...(req.aggregations ? { aggregations: req.aggregations } : {}),
      ...(reqOrder.filter((o) => !isExtra(o?.field)).length ? { orderBy: reqOrder.filter((o) => !isExtra(o?.field)) } : {}),
      limit,
    };
    // Extras are validated here: the operators and value shapes of their filters go through the same schema.
    for (const x of reqFilters.filter((y) => isExtra(y?.field))) {
      validateReportingQuerySpec({ entity, filters: [{ ...x, field: 'id' }] });
    }
    const validated = validateReportingQuerySpec(forValidation);
    const entityDef = await this.entityFor(user, validated.spec, validated.entityDef);
    const asked = withCurrencySplit(validated.spec, entityDef);
    const spec = withLiveSplit(asked, entityDef);
    // Rows that were added by the split must not push others out.
    const groupLimit = spec === asked ? limit : LIVE_MAX_ROWS;
    const dollars = hiddenDollars(user, entityDef);
    // A filter or an order over hidden dollars would give them away, so it sees the dollar orders only.
    const probes = [...reqFilters, ...(groupedReq ? [] : reqOrder)].some((x) => dollars.fields.includes(x.field));
    const fields = liveFieldsFor(entityDef, extras);

    const where: Record<string, unknown> = {
      AND: [
        this.scopedWhere(user, entityDef, spec),
        ...reqFilters.map((x) => filterToWhere(entityDef.prismaModel, fields[x.field], x)),
        ...(probes ? [notLira(entityDef.prismaModel, dollars.orderCurrency)] : []),
      ],
    };

    return withTenantRls(this.prisma, user, async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL TRANSACTION READ ONLY');
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${QUERY_TIMEOUT_MS}'`);
      const delegate = (tx as unknown as Record<string, {
        findMany: (args: unknown) => Promise<Array<Record<string, unknown>>>;
        count: (args: unknown) => Promise<number>;
      }>)[entityDef.prismaModel];
      if (!delegate || typeof delegate.findMany !== 'function') {
        throw new BadRequestException(`Reporting model "${entityDef.prismaModel}" is unavailable.`);
      }

      if (groupedReq) {
        const scanned = await delegate.findMany({ where, select: entityDef.prismaSelect, take: LIVE_MAX_SCAN_ROWS + 1 });
        const truncated = scanned.length > LIVE_MAX_SCAN_ROWS;
        const bounded = truncated ? scanned.slice(0, LIVE_MAX_SCAN_ROWS) : scanned;
        const keys = Object.keys(entityDef.fields);
        const flat = bounded.map((rec) => flatRow(rec, keys, entityDef, dollars));
        const g = groupAndAggregate(flat, spec, entityDef);
        const order = spec.orderBy?.[0] ?? { field: g.columns[g.columns.length - 1]?.key, dir: 'desc' as const };
        g.rows.sort((a, b) => {
          const av = a[order.field];
          const bv = b[order.field];
          const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av ?? '').localeCompare(String(bv ?? ''));
          return order.dir === 'asc' ? cmp : -cmp;
        });
        const rows = g.rows.slice(0, groupLimit);
        return {
          entity,
          entityLabel: entityDef.label,
          total: bounded.length,
          returned: rows.length,
          truncated,
          grouped: true,
          groups: g.rows.length,
          columns: g.columns.map((c) => ({ key: c.key, label: c.label })),
          rows,
          ...noteOf(rows, [
            (probes || (dollars.leftOut && namedFields(spec).some((f) => dollars.fields.includes(f)))) && DOLLAR_ORDERS_NOTE,
            spec !== asked && COD_STATUS_NOTE,
          ]),
        };
      }

      const wanted = reqFields.length ? reqFields : (LIVE_DEFAULT_FIELDS[entity] ?? Object.keys(fields).filter((k) => k !== 'id' && !k.endsWith('Id')).slice(0, 10));
      const picked = wanted.filter((k) => fields[k]);
      const cur = entityDef.currencyField;
      const selected =
        cur && fields[cur] && !picked.includes(cur) && picked.some((k) => entityDef.perCurrencyFields?.includes(k)) ? [...picked, cur] : picked;
      const usedExtras = selected.map((k) => extras[k]).filter(Boolean);
      const orderBy = reqOrder.length
        ? reqOrder.filter((o) => fields[o.field] && !fields[o.field].constant).map((o) => orderToPrisma(fields[o.field], o.dir === 'asc' ? 'asc' : 'desc'))
        : entityDef.defaultDateField && fields[entityDef.defaultDateField]
          ? [orderToPrisma(fields[entityDef.defaultDateField], 'desc')]
          : [];

      // The database can only order by the column itself. An amount with added rows is ordered here, before the cut.
      const orderHere = reqOrder.some((o) => entityDef.fields[o.field]?.plusRows);
      const orderExtras = orderHere ? reqOrder.map((o) => extras[o.field]).filter(Boolean) : [];
      const [total, found] = await Promise.all([
        delegate.count({ where }),
        delegate.findMany({ where, select: selectWithExtras(entityDef.prismaSelect, [...usedExtras, ...orderExtras]), orderBy, take: orderHere ? LIVE_MAX_SCAN_ROWS : limit }),
      ]);
      const orderKeys = (rec: Record<string, unknown>): FlatRow =>
        Object.fromEntries(reqOrder.map(({ field }) => [field, extras[field] ? readPath(rec, extras[field].path) : (extractValue(rec, field, entityDef) as FlatRow[string])]));
      const compare = byOrder(reqOrder);
      const records = orderHere
        ? found.map((rec) => ({ rec, keys: orderKeys(rec) })).sort((a, b) => compare(a.keys, b.keys)).slice(0, limit).map((r) => r.rec)
        : found;
      const rows = records.map((rec) => {
        const flat = flatRow(rec, selected.filter((k) => !extras[k]), entityDef, dollars);
        const out: FlatRow = {};
        for (const k of selected) {
          const ex = extras[k];
          const v = ex ? readPath(rec, ex.path) : flat[k];
          out[k] = fields[k].type === 'date' && typeof v === 'string' && v.length >= 16 ? v.slice(0, 16).replace('T', ' ') : (v as FlatRow[string]);
        }
        return out;
      });
      return {
        entity,
        entityLabel: entityDef.label,
        total,
        returned: rows.length,
        truncated: total > rows.length,
        grouped: false,
        columns: selected.map((k) => ({ key: k, label: fields[k].label })),
        rows,
        ...noteOf(rows, [(probes || (dollars.leftOut && selected.some((k) => dollars.fields.includes(k)))) && DOLLAR_ORDERS_NOTE]),
      };
    });
  }

  /** The entity as this person may read it. The prices of a plan are hidden while new orders are in SYP (D-182). */
  private async entityFor(user: AuthPrincipal, spec: ReportingQuerySpec, def: ReportingEntityDef): Promise<ReportingEntityDef> {
    const entityDef = entityDefForRole(user.role, spec, def);
    if (!entityDef.priceListFields || canSeeDollars(user) || (await currentOrderCurrency(this.prisma)) !== 'SYP_NEW') return entityDef;
    return refuseFields(spec, entityDef, entityDef.priceListFields);
  }

  /**
   * Tenant, warehouse and date scope of a query as a Prisma where (shared by reports and live data).
   * Non-global users can never leave their company.
   */
  private scopedWhere(
    user: AuthPrincipal,
    entityDef: ReportingEntityDef,
    spec: ReportingQuerySpec,
    runtimeOverrides?: { companyId?: string; warehouseId?: string; dateFrom?: string; dateTo?: string },
  ): Record<string, unknown> {
    // 1. Resolve strict tenant company scope (non-global users can NEVER escape their companyId)
    const requestedCompanyFromFilters = spec.filters?.find(
      (f) => f.field === 'companyId' && f.op === 'eq' && typeof f.value === 'string',
    )?.value as string | undefined;

    const requestedCompanyId = runtimeOverrides?.companyId || requestedCompanyFromFilters;
    let enforcedCompanyId: string | undefined;

    if (user.tenantScope !== 'all') {
      if (!user.companyId) {
        throw new ForbiddenException('Your account is not associated with a tenant company.');
      }
      if (requestedCompanyId && requestedCompanyId !== user.companyId) {
        throw new ForbiddenException(
          'Cross-company reporting queries are forbidden for your role.',
        );
      }
      enforcedCompanyId = user.companyId;
    } else {
      enforcedCompanyId = readCompanyIdFilter(this.companyAccess, user, requestedCompanyId);
    }

    // 2. Build parameterized Prisma where clause for DB-side pushdown (tenant + warehouse + date)
    const where: Record<string, unknown> = { ...entityDef.baseWhere };
    if (enforcedCompanyId) {
      if (entityDef.companyScope === 'direct') {
        where.companyId = enforcedCompanyId;
      } else if (entityDef.companyScope === 'via_oms_order') {
        where.order = { ...(where.order as object), companyId: enforcedCompanyId };
      } else if (entityDef.companyScope === 'via_outbound_order') {
        where.outboundOrder = { ...(where.outboundOrder as object), companyId: enforcedCompanyId };
      } else if (entityDef.companyScope === 'via_workflow') {
        where.workflowInstance = { ...(where.workflowInstance as object), companyId: enforcedCompanyId };
      } else if (entityDef.companyScope === 'via_relation_path') {
        const path = entityDef.companyPath ?? [];
        if (path.length === 0) {
          // Fail closed: a relation-scoped entity must name where its company lives.
          throw new ForbiddenException('Tenant scope is not defined for this reporting entity.');
        }
        let nested: Record<string, unknown> = { companyId: enforcedCompanyId };
        for (let i = path.length - 1; i >= 0; i -= 1) nested = { [path[i]]: nested };
        Object.assign(where, nested);
      }
    }

    const effectiveWarehouseId =
      runtimeOverrides?.warehouseId ||
      (spec.filters?.find(
        (f) => f.field === 'warehouseId' && f.op === 'eq' && typeof f.value === 'string',
      )?.value as string | undefined);

    if (effectiveWarehouseId) {
      if (entityDef.warehouseField === 'warehouseId') {
        where.warehouseId = effectiveWarehouseId;
      } else if (entityDef.companyScope === 'via_workflow') {
        where.workflowInstance = {
          ...(where.workflowInstance as object),
          warehouseId: effectiveWarehouseId,
        };
      }
    }

    const effectiveDateFrom = runtimeOverrides?.dateFrom || spec.dateRange?.from;
    const effectiveDateTo = runtimeOverrides?.dateTo || spec.dateRange?.to;
    const dateField = spec.dateRange?.field || entityDef.defaultDateField;

    if (dateField && (effectiveDateFrom || effectiveDateTo)) {
      const dateCond: Record<string, Date> = {};
      if (effectiveDateFrom) {
        const d = new Date(effectiveDateFrom);
        if (Number.isNaN(d.getTime())) {
          throw new BadRequestException(`Invalid dateFrom value: "${effectiveDateFrom}".`);
        }
        dateCond.gte = d;
      }
      if (effectiveDateTo) {
        const d = new Date(effectiveDateTo);
        if (Number.isNaN(d.getTime())) {
          throw new BadRequestException(`Invalid dateTo value: "${effectiveDateTo}".`);
        }
        // If date-only YYYY-MM-DD, include entire end day
        if (/^\d{4}-\d{2}-\d{2}$/.test(effectiveDateTo.trim())) {
          d.setUTCHours(23, 59, 59, 999);
        }
        dateCond.lte = d;
      }

      const dfDef = entityDef.fields[dateField];
      if (dfDef && !dfDef.relationPath) {
        where[dateField] = dateCond;
      } else if (dfDef?.relationPath && dfDef.relationPath.length === 2) {
        const [rel, col] = dfDef.relationPath;
        where[rel] = { ...(where[rel] as object), [col]: dateCond };
      }
    }

    return where;
  }
}
