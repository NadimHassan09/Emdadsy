import { UserRole } from '@prisma/client';

/**
 * M1-06 (D-132, D-136): fixed read-only roles and hidden money fields, in one place.
 *
 * - READ_ONLY_ROLES never write (ReadOnlyRoleGuard).
 * - FIXED_AREA_ROLES read only their area (FixedRoleAreaGuard): everything else is refused.
 * - MONEY_HIDDEN_ROLES never receive a money field (MoneyFieldsInterceptor) and no file export that
 *   could carry money.
 * Finance levels (finance-level.guard.ts, D-007, D-019) are not changed here.
 */
export const READ_ONLY_ROLES: readonly string[] = [UserRole.viewer, UserRole.oms_readonly, UserRole.wms_readonly];
export const FIXED_AREA_ROLES: readonly string[] = [UserRole.oms_readonly, UserRole.wms_readonly];
export const MONEY_HIDDEN_ROLES: readonly string[] = [
  UserRole.oms_readonly,
  UserRole.wms_readonly,
  UserRole.inventory_controller,
];

export function isReadOnlyRole(role: string | null | undefined): boolean {
  return !!role && READ_ONLY_ROLES.includes(role);
}

export function hidesMoney(role: string | null | undefined): boolean {
  return !!role && MONEY_HIDDEN_ROLES.includes(role);
}

/** Read by both fixed roles: their own sign-in, notifications, the main dashboard, clients, warehouses. */
const SHARED_AREA = ['auth', 'notifications', 'realtime', 'dashboard', 'companies', 'warehouses'];

/** API path prefixes (after /api) each fixed role may read. Anything else is refused. */
export const FIXED_ROLE_AREAS: Record<string, readonly string[]> = {
  [UserRole.oms_readonly]: [...SHARED_AREA, 'oms', 'shipping/providers', 'shipping/geo', 'shipping/babel/geo'],
  [UserRole.wms_readonly]: [
    ...SHARED_AREA,
    'inbound-orders',
    'outbound-orders',
    'inventory',
    'products',
    'locations',
    'tasks',
    'cycle-count',
    'return-orders',
    'adjustments',
    'workers',
    'workflows',
  ],
};

/** The request path without the `/api` prefix, the query and the trailing slash. */
export function apiPath(pathOrUrl: string): string {
  const p = (pathOrUrl.split('?')[0] ?? '').replace(/\/+$/, '');
  return p.replace(/^\/?api\//, '').replace(/^\//, '');
}

export function isFixedRolePathAllowed(role: string, pathOrUrl: string): boolean {
  const areas = FIXED_ROLE_AREAS[role];
  if (!areas) return true;
  const p = apiPath(pathOrUrl);
  return areas.some((a) => p === a || p.startsWith(`${a}/`));
}

/** Money areas: refused as a whole to the money-hidden roles (field filtering alone is not enough here). */
export const MONEY_AREAS: readonly string[] = [
  'billing',
  'cod',
  'finance',
  'client/finances',
  'client/settlements',
  'shipping/fee-rates',
  'shipping/fx',
  'shipping/rates',
];
/** Read by every signed-in role to draw the menus; carries no money. */
const MONEY_AREA_OPEN = ['finance/features'];

export function isMoneyAreaRefused(role: string | null | undefined, pathOrUrl: string): boolean {
  if (!hidesMoney(role)) return false;
  const p = apiPath(pathOrUrl);
  const under = (a: string) => p === a || p.startsWith(`${a}/`);
  if (MONEY_AREA_OPEN.some(under)) return false;
  return MONEY_AREAS.some(under) || /^shipping\/orders\/[^/]+\/carrier-costs/.test(p);
}

/** Exports that carry no money (the inventory module has no money fields). */
const MONEYLESS_EXPORTS = ['inventory/ledger/export', 'inventory/stock/by-product/export'];

/** A file export cannot be filtered field by field, so money-hidden roles get none of them. */
export function isMoneyExportRefused(role: string | null | undefined, pathOrUrl: string): boolean {
  if (!hidesMoney(role)) return false;
  const p = apiPath(pathOrUrl);
  if (MONEYLESS_EXPORTS.some((e) => p === e || p.startsWith(`${e}/`))) return false;
  return p.split('/').some((seg) => seg.startsWith('export') || /\.(pdf|csv|xlsx)$/i.test(seg));
}

// ── Money fields ──────────────────────────────────────────────────────────────────────────────

/** Money field names that the word rules below do not catch. */
const MONEY_KEYS = new Set([
  'cod',
  'net',
  'grandTotal',
  'lineTotal',
  'adjustmentsTotal',
  'totalDebits',
  'totalCredits',
  'availableBalance',
  'currentBalance',
  'pendingBalance',
  'settledBalanceBefore',
  'settledBalanceAfter',
  'baseRate',
  'manualRate',
  'lastAutoRate',
  'fxRate',
  'accountFxRate',
  'clientShippingRate',
  'clientShippingRateBreakdown',
  'rateStorage',
  'rateInboundHandling',
  'rateOutboundHandling',
  'rateReturnProcessing',
  'rateValueAddedServices',
  'shippingMargin',
  'incrementCharge',
  'payoutLocked',
]);

/** A field whose name contains one of these words is money (camelCase or snake_case words). */
const MONEY_WORDS = new Set([
  'price',
  'prices',
  'fee',
  'fees',
  'cost',
  'costs',
  'amount',
  'amounts',
  'subtotal',
  'revenue',
  'margin',
  'profit',
  'charge',
  'charges',
  'vat',
  'discount',
  'payout',
  'payouts',
  'settlement',
  'settlements',
  'invoice',
  'invoices',
  'usd',
]);

/** An object holding one of these is an order (or order-like): its plain `total` is the money total. */
const ORDER_CONTEXT_KEYS = ['orderNumber', 'subtotal', 'shippingFee', 'codAmount', 'lines'];

function words(key: string): string[] {
  return key
    .split(/_|(?<=[a-z0-9])(?=[A-Z])/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

export function isMoneyKey(key: string, holder: Record<string, unknown>): boolean {
  if (MONEY_KEYS.has(key)) return true;
  if (/^cod[A-Z_]/.test(key)) return true;
  if (key === 'total') return ORDER_CONTEXT_KEYS.some((k) => k in holder);
  return words(key).some((w) => MONEY_WORDS.has(w));
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * P-011 (client 2026-12-20): the OMS follow-up caller needs the COD amount when phoning the
 * customer to confirm delivery. Every other money field stays hidden; other roles have no exception.
 */
export const MONEY_KEYS_VISIBLE_BY_ROLE: Readonly<Record<string, readonly string[]>> = {
  [UserRole.oms_readonly]: ['codAmount'],
};

/** A copy of the value without money fields, at any depth. Dates, buffers and the like pass through. */
export function stripMoneyFields<T>(value: T, role?: string | null): T {
  if (Array.isArray(value)) return value.map((v) => stripMoneyFields(v, role)) as unknown as T;
  if (!isPlainObject(value)) return value;
  const visible =
    role && Object.prototype.hasOwnProperty.call(MONEY_KEYS_VISIBLE_BY_ROLE, role)
      ? MONEY_KEYS_VISIBLE_BY_ROLE[role]
      : undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (isMoneyKey(k, value) && !visible?.includes(k)) continue;
    out[k] = stripMoneyFields(v, role);
  }
  return out as T;
}
