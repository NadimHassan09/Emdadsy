import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { storedCodesFor, type CurrencyKind } from './reporting-currency';
import type { ReportingEntityDef, ReportingFieldDef, ReportingQuerySpec } from './reporting-schema.allowlist';

/**
 * Live data for the AI assistant chat (owner 2026-12-11): the assistant reads business data to answer
 * questions such as "the last 10 OMS orders". Read only. Reports keep the strict allowlist in
 * reporting-schema.allowlist.ts; the extra fields below exist ONLY for the chat answer and are never
 * written into a report file.
 */

export const LIVE_DEFAULT_ROWS = 10;
export const LIVE_MAX_ROWS = 50;
/** Grouped answers scan at most this many matching rows (filters already run in SQL). */
export const LIVE_MAX_SCAN_ROWS = 20_000;

export interface LiveExtraField {
  key: string;
  label: string;
  type: 'string' | 'date' | 'number';
  /** Prisma path from the row, e.g. ['recipientPhone'] or ['omsOrder', 'orderNumber']. */
  path: string[];
  /** Recipient contact data (name, phone, address): only when the caller allows contact data. */
  contact: boolean;
}

const f = (key: string, label: string, path: string[], contact = false): LiveExtraField => ({
  key,
  label,
  type: 'string',
  path,
  contact,
});

const RECIPIENT_FIELDS = (): Record<string, LiveExtraField> => ({
  trackingNumber: f('trackingNumber', 'Tracking Number (AWB)', ['trackingNumber']),
  recipientName: f('recipientName', 'Recipient Name', ['recipientName'], true),
  recipientPhone: f('recipientPhone', 'Recipient Phone', ['recipientPhone'], true),
  addressLine1: f('addressLine1', 'Address', ['addressLine1'], true),
  addressLine2: f('addressLine2', 'Address Line 2', ['addressLine2'], true),
});

/** Chat-only fields per entity, on top of the reporting allowlist. */
export const LIVE_EXTRA_FIELDS: Record<string, Record<string, LiveExtraField>> = {
  oms_orders: RECIPIENT_FIELDS(),
  outbound_orders: RECIPIENT_FIELDS(),
  oms_returns: { orderNumber: f('orderNumber', 'Order Number', ['omsOrder', 'orderNumber']) },
  cod_records: { orderNumber: f('orderNumber', 'Order Number', ['omsOrder', 'orderNumber']) },
  carrier_shipments: {
    awb: f('awb', 'AWB', ['externalAwb']),
    trackingNumber: f('trackingNumber', 'Tracking Number', ['trackingNumber']),
    orderNumber: f('orderNumber', 'Outbound Order Number', ['outboundOrder', 'orderNumber']),
  },
};

/**
 * What the assistant shows when the user does not say which details they want ("tell me about the
 * last 10 orders"). Money and contact fields are dropped later when the caller may not see them.
 */
export const LIVE_DEFAULT_FIELDS: Record<string, string[]> = {
  oms_orders: ['orderNumber', 'companyName', 'status', 'recipientName', 'recipientPhone', 'city', 'codAmount', 'currency', 'carrier', 'trackingNumber', 'createdAt'],
  outbound_orders: ['orderNumber', 'companyName', 'status', 'recipientName', 'recipientPhone', 'city', 'codAmount', 'currency', 'carrier', 'trackingNumber', 'createdAt'],
  inbound_orders: ['orderNumber', 'companyName', 'status', 'sourceType', 'expectedArrivalDate', 'completedAt', 'createdAt'],
  oms_order_lines: ['productSku', 'productName', 'companyName', 'orderStatus', 'requestedQuantity', 'unitPrice', 'lineTotal', 'currency', 'orderCreatedAt'],
  current_stock: ['productSku', 'productName', 'companyName', 'warehouseCode', 'locationPath', 'quantityOnHand', 'quantityReserved', 'quantityAvailable'],
  inventory_ledger: ['productSku', 'productName', 'companyName', 'movementType', 'referenceType', 'quantity', 'createdAt'],
  return_orders: ['orderNumber', 'companyName', 'warehouseCode', 'status', 'createdAt', 'completedAt'],
  oms_returns: ['orderNumber', 'companyName', 'status', 'carrierReturnStage', 'createdAt'],
  cod_records: ['orderNumber', 'companyName', 'status', 'city', 'carrier', 'originalAmount', 'currency', 'createdAt'],
  invoices: ['invoiceNumber', 'companyName', 'status', 'grandTotal', 'settledAmount', 'issuedAt', 'dueDate'],
  settlements: ['number', 'companyName', 'status', 'codTotal', 'chargesTotal', 'net', 'codTotalSyp', 'chargesTotalSyp', 'netSyp', 'settledAt', 'createdAt'],
  settlement_lines: ['settlementNumber', 'companyName', 'lineType', 'codAmount', 'codFee', 'shippingFee', 'fulfillmentFee', 'subscriptionFee', 'net', 'currency'],
  carrier_shipments: ['orderNumber', 'awb', 'providerCode', 'status', 'lastTrackingStatus', 'companyName', 'city', 'createdAt'],
  warehouse_tasks: ['taskType', 'status', 'priority', 'companyName', 'warehouseCode', 'createdAt', 'completedAt'],
  products: ['sku', 'name', 'companyName', 'uom', 'status', 'createdAt'],
};

/** Never readable through the assistant, whatever the caller asks (emails, passwords, secrets). */
const FORBIDDEN_FIELD_RE = /email|password|passwd|token|secret|apikey|googlesub|webhook|credential|otp/;
const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, '');

export function isForbiddenLiveField(key: string): boolean {
  return FORBIDDEN_FIELD_RE.test(norm(key));
}

/** The chat-only extras of an entity the caller may read. */
export function liveExtrasFor(entity: string, allowContact: boolean): Record<string, LiveExtraField> {
  const all = LIVE_EXTRA_FIELDS[entity] ?? {};
  return Object.fromEntries(Object.entries(all).filter(([, d]) => allowContact || !d.contact));
}

// ── Prisma helpers ─────────────────────────────────────────────────────────

type PrismaField = { name: string; kind: string; type: string; isRequired: boolean };

function modelFields(model: string): PrismaField[] {
  const name = model.charAt(0).toUpperCase() + model.slice(1);
  return (Prisma.dmmf.datamodel.models.find((m) => m.name === name)?.fields ?? []) as unknown as PrismaField[];
}

/** The Prisma field at the end of a path from a model ('omsOrder' + ['company','name'] → Company.name). */
export function resolveLeaf(prismaModel: string, path: string[]): PrismaField | null {
  let fields = modelFields(prismaModel);
  for (let i = 0; i < path.length; i += 1) {
    const fd = fields.find((x) => x.name === path[i]);
    if (!fd) return null;
    if (i === path.length - 1) return fd;
    if (fd.kind !== 'object') return null;
    fields = modelFields(fd.type);
  }
  return null;
}

function enumValues(enumName: string): string[] {
  const e = Prisma.dmmf.datamodel.enums.find((x) => x.name === enumName);
  return (e?.values ?? []).map((v) => v.name);
}

/** Wraps a condition in the relation path: ['company','name'] + c → { company: { name: c } }. */
export function nest(path: string[], cond: unknown): Record<string, unknown> {
  let out: unknown = cond;
  for (let i = path.length - 1; i >= 0; i -= 1) out = { [path[i]]: out };
  return out as Record<string, unknown>;
}

/** Adds the extras' columns to the entity's select tree (never `select: *`). */
export function selectWithExtras(base: Record<string, unknown>, extras: LiveExtraField[]): Record<string, unknown> {
  const out = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
  for (const ex of extras) {
    let node = out;
    ex.path.forEach((seg, i) => {
      if (i === ex.path.length - 1) {
        node[seg] = true;
        return;
      }
      const cur = node[seg];
      const sel =
        cur && typeof cur === 'object' && (cur as { select?: unknown }).select
          ? ((cur as { select: Record<string, unknown> }).select)
          : {};
      node[seg] = { select: sel };
      node = sel;
    });
  }
  return out;
}

export interface LiveFieldDef {
  key: string;
  label: string;
  type: ReportingFieldDef['type'];
  path: string[];
  currency?: CurrencyKind;
  constant?: string;
}

export type LiveFilter = NonNullable<ReportingQuerySpec['filters']>[number];

function toDate(v: unknown): Date {
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw new BadRequestException(`"${String(v)}" is not a date.`);
  return d;
}

/**
 * One filter as a Prisma where fragment, run in SQL (so counts and "latest" are exact, not taken from
 * a capped scan). Enum columns accept only their real values; text compares ignore case.
 */
export function filterToWhere(prismaModel: string, def: LiveFieldDef, flt: LiveFilter): Record<string, unknown> {
  const leaf = resolveLeaf(prismaModel, def.path);
  if (!leaf) throw new BadRequestException(`Cannot filter on "${def.key}".`);
  if (def.currency) {
    if (!['eq', 'neq', 'in', 'contains'].includes(flt.op)) throw new BadRequestException(`"${def.key}" can only be compared with eq, neq, in or contains.`);
    return { OR: storedCodesFor(def.currency, flt.op, flt.value).filter((c) => c !== null || !leaf.isRequired).map((c) => nest(def.path, c)) };
  }
  const values = Array.isArray(flt.value) ? flt.value : [flt.value];

  if (leaf.kind === 'enum') {
    const allowed = enumValues(leaf.type);
    const pick = (v: unknown) => allowed.find((a) => a.toLowerCase() === String(v).trim().toLowerCase().replace(/[\s-]+/g, '_'));
    let list: string[];
    if (flt.op === 'contains') {
      const needle = String(flt.value).toLowerCase().replace(/[\s-]+/g, '_');
      list = allowed.filter((a) => a.toLowerCase().includes(needle));
    } else if (flt.op === 'eq' || flt.op === 'in' || flt.op === 'neq') {
      list = values.map(pick).filter((x): x is string => Boolean(x));
    } else {
      throw new BadRequestException(`"${def.key}" can only be compared with eq, neq, in or contains.`);
    }
    if (flt.op === 'neq') return { NOT: nest(def.path, { in: list }) };
    return nest(def.path, { in: list });
  }

  const isDate = def.type === 'date' || leaf.type === 'DateTime';
  const isNumber = def.type === 'number' || ['Int', 'Float', 'Decimal', 'BigInt'].includes(leaf.type);
  const isBool = leaf.type === 'Boolean';
  const isUuid = def.type === 'uuid';
  const cast = (v: unknown) => (isDate ? toDate(v) : isNumber ? Number(v) : isBool ? v === true || String(v) === 'true' : String(v));
  const text = !isDate && !isNumber && !isBool && !isUuid;

  switch (flt.op) {
    case 'eq':
      return nest(def.path, text ? { equals: String(flt.value), mode: 'insensitive' } : { equals: cast(flt.value) });
    case 'neq':
      return { NOT: nest(def.path, text ? { equals: String(flt.value), mode: 'insensitive' } : { equals: cast(flt.value) }) };
    case 'in':
      return text
        ? { OR: values.map((v) => nest(def.path, { equals: String(v), mode: 'insensitive' })) }
        : nest(def.path, { in: values.map(cast) });
    case 'contains':
      if (!text && !isUuid) throw new BadRequestException(`"${def.key}" cannot use contains.`);
      return nest(def.path, { contains: String(flt.value), mode: 'insensitive' });
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte':
      if (!isDate && !isNumber) throw new BadRequestException(`"${def.key}" cannot use ${flt.op}.`);
      return nest(def.path, { [flt.op]: cast(flt.value) });
  }
}

/** Order clause for a field (relation fields sort through their relation). */
export function orderToPrisma(def: LiveFieldDef, dir: 'asc' | 'desc'): Record<string, unknown> {
  return nest(def.path, dir);
}

/** The read path of an allowlisted field (its relation path, or its own name). */
export function pathOfField(fd: ReportingFieldDef): string[] {
  return fd.relationPath ?? [fd.key];
}

/** Fields the assistant can read on an entity: the allowlist (role-filtered) plus the allowed extras. */
export function liveFieldsFor(entityDef: ReportingEntityDef, extras: Record<string, LiveExtraField>): Record<string, LiveFieldDef> {
  const out: Record<string, LiveFieldDef> = {};
  for (const fd of Object.values(entityDef.fields)) {
    out[fd.key] = { key: fd.key, label: fd.label, type: fd.type, path: pathOfField(fd), currency: fd.currency, constant: fd.constant };
  }
  for (const ex of Object.values(extras)) out[ex.key] = { key: ex.key, label: ex.label, type: ex.type, path: ex.path };
  return out;
}

/** The real values of an enum field (e.g. OMS order statuses), or [] for other fields. */
export function enumValuesFor(prismaModel: string, path: string[]): string[] {
  const leaf = resolveLeaf(prismaModel, path);
  return leaf?.kind === 'enum' ? enumValues(leaf.type) : [];
}
