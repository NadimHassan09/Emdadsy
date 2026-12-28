import { createHash } from 'crypto';

import { outsideCode, parseOrderCurrency } from '../../common/money/order-currency';

/**
 * D-149: pure helpers of the order intake log. Every attempt to create an OMS order is recorded with
 * what arrived exactly as it arrived, what the system processed, who sent it and from where, the
 * transport facts and the answer. No secret header (Authorization, cookies, API key and secret) is kept.
 */

export type OrderIntakeChannel = 'api' | 'client_form' | 'client_import' | 'admin_form' | 'admin_import';
export type OrderIntakeOutcome = 'created' | 'duplicate' | 'refused' | 'failed' | 'aborted';

/** Requests without a valid login or API key keep only this much, so strangers cannot fill the disk. */
export const ANONYMOUS_BODY_MAX_CHARS = 16 * 1024;
/** The raw body is kept up to the JSON body limit (1 MB); the answer up to 256 KB. */
export const RAW_BODY_MAX_CHARS = 1024 * 1024;
export const RESPONSE_BODY_MAX_CHARS = 256 * 1024;
/** Import files are at most 5 MB (the upload limit), so the original file is always kept whole. */
export const FILE_MAX_BYTES = 5 * 1024 * 1024;
export const ORDER_INTAKE_RETENTION_DAYS = 180;

const ROUTES: Array<{ path: string; channel: OrderIntakeChannel }> = [
  { path: '/api/v1/oms/orders', channel: 'api' },
  { path: '/api/client/oms/orders', channel: 'client_form' },
  { path: '/api/client/oms/orders/import', channel: 'client_import' },
  { path: '/api/oms/orders', channel: 'admin_form' },
  { path: '/api/oms/orders/import', channel: 'admin_import' },
];

/** The channel of a request that creates OMS orders, or null for every other request. */
export function intakeChannelFor(method: string | undefined, url: string | undefined): OrderIntakeChannel | null {
  if ((method ?? '').toUpperCase() !== 'POST') return null;
  const path = (url ?? '').split('?')[0].replace(/\/+$/, '');
  return ROUTES.find((r) => r.path === path)?.channel ?? null;
}

const KEPT_HEADERS = [
  'host',
  'content-type',
  'content-length',
  'content-encoding',
  'transfer-encoding',
  'accept',
  'accept-encoding',
  'accept-language',
  'user-agent',
  'origin',
  'referer',
  'x-request-id',
  'x-correlation-id',
  'idempotency-key',
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-real-ip',
  'cf-connecting-ip',
  'connection',
  'expect',
];

/** The request headers worth keeping; secrets (authorization, cookie, x-api-key, x-api-secret) never. */
export function keptHeaders(headers: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of KEPT_HEADERS) {
    const v = headers[name];
    if (v === undefined) continue;
    out[name] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  return out;
}

/**
 * The client's IP. Each of our Nginx proxies appends the address it saw to X-Forwarded-For, so the last
 * public address is the one host Nginx really saw; anything before it was typed by the sender and can be
 * false (the whole chain is kept). The socket address is the last proxy (e.g. 172.16.2.4): proxyIp.
 */
export function clientIpFrom(
  headers: Record<string, string | string[] | undefined>,
  socketIp: string | undefined,
): { clientIp: string | null; forwardedFor: string | null; proxyIp: string | null } {
  const xffRaw = headers['x-forwarded-for'];
  const forwardedFor = (Array.isArray(xffRaw) ? xffRaw.join(', ') : xffRaw)?.trim() || null;
  const chain = (forwardedFor ?? '').split(',').map(cleanIp).filter((v): v is string => !!v);
  const proxyIp = cleanIp(socketIp);
  const lastPublic = [...chain].reverse().find((ip) => !isPrivateIp(ip));
  return { clientIp: lastPublic ?? chain[0] ?? proxyIp, forwardedFor, proxyIp };
}

function isPrivateIp(ip: string): boolean {
  return /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(ip);
}

function cleanIp(ip: string | undefined | null): string | null {
  if (!ip) return null;
  const v = ip.trim();
  return (v.startsWith('::ffff:') ? v.slice(7) : v).slice(0, 64) || null;
}

export function toNumberOrNull(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(Array.isArray(v) ? v[0] : v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function capText(text: string | null | undefined, max: number): { text: string | null; truncated: boolean } {
  if (text === null || text === undefined) return { text: null, truncated: false };
  return { text: dbText(text.slice(0, max)), truncated: text.length > max };
}

/** Postgres refuses NUL and half surrogate pairs; they become U+FFFD so odd data is still logged. */
export function dbText(text: string): string {
  return text
    .replace(/\u0000/g, '\uFFFD')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
}

export function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/** JSON that Postgres JSONB accepts (no undefined, no functions, no NUL or half surrogates). */
export function jsonSafe(value: unknown): unknown {
  if (value === undefined) return null;
  try {
    return cleanStrings(JSON.parse(JSON.stringify(value)));
  } catch {
    return null;
  }
}

function cleanStrings(v: unknown): unknown {
  if (typeof v === 'string') return dbText(v);
  if (Array.isArray(v)) return v.map(cleanStrings);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [dbText(k), cleanStrings(x)]));
  }
  return v;
}

export type IntakeChange = { path: string; received: unknown; processed: unknown; kind: 'changed' | 'removed' | 'added' };

/**
 * Field-by-field differences between what the client sent (the raw body parsed as JSON) and what the
 * system processed (the validated input). Shows dropped fields, converted types and trimmed text.
 */
export function intakeChanges(received: unknown, processed: unknown, path = '', out: IntakeChange[] = []): IntakeChange[] {
  if (out.length >= 200) return out;
  const isObj = (v: unknown) => v !== null && typeof v === 'object';
  if (isObj(received) && isObj(processed) && Array.isArray(received) === Array.isArray(processed)) {
    const keys = new Set([...Object.keys(received as object), ...Object.keys(processed as object)]);
    for (const k of keys) {
      const p = Array.isArray(received) ? `${path}[${k}]` : path ? `${path}.${k}` : k;
      const r = (received as Record<string, unknown>)[k];
      const q = (processed as Record<string, unknown>)[k];
      if (!(k in (processed as object))) {
        if (r !== undefined) out.push({ path: p, received: r, processed: null, kind: 'removed' });
      } else if (!(k in (received as object))) {
        if (q !== undefined && q !== null) out.push({ path: p, received: null, processed: q, kind: 'added' });
      } else {
        intakeChanges(r, q, p, out);
      }
    }
    return out;
  }
  if (JSON.stringify(received) !== JSON.stringify(processed)) {
    out.push({ path: path || '(body)', received: received ?? null, processed: processed ?? null, kind: 'changed' });
  }
  return out;
}

export function parseJsonOrNull(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The outcome from the HTTP answer (or the lack of one). */
export function intakeOutcome(statusCode: number | null, finished: boolean, response: unknown): OrderIntakeOutcome {
  if (!finished || statusCode === null) return 'aborted';
  if (statusCode >= 500) return 'failed';
  if (statusCode >= 400) return 'refused';
  const data = (response as { data?: Record<string, unknown> } | null)?.data;
  if (data?.idempotentReplay === true) return 'duplicate';
  // An import answers 200 even when no row was created: judge it by its counts.
  if (data && typeof data.created === 'number') {
    if (data.created > 0) return 'created';
    if (Number(data.duplicate ?? 0) > 0 && Number(data.invalid ?? 0) === 0) return 'duplicate';
    return 'refused';
  }
  return 'created';
}

function str(v: unknown, max: number): string | null {
  if (v === undefined || v === null) return null;
  const s = typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v);
  return dbText(s.slice(0, max));
}

/** One line for an import: how many orders were created and why the other rows were refused. */
function importSummary(data: Record<string, unknown> | null): string | null {
  if (!data || typeof data.created !== 'number') return null;
  const n = (k: string) => Number(data[k] ?? 0) || 0;
  const errors = (Array.isArray(data.errors) ? data.errors : []) as Array<Record<string, unknown>>;
  if (!n('invalid') && !n('duplicate') && !n('incomplete') && errors.length === 0) return null;
  const rows = errors.slice(0, 20).map((e) => `Row ${String(e.rowNumber ?? '?')}: ${String(e.error ?? e.reason ?? '')}`);
  return `${n('created')} created, ${n('invalid')} refused, ${n('duplicate')} duplicate, ${n('incomplete')} incomplete. ${rows.join(' ')}`.trim();
}

function codFromLines(b: Record<string, unknown>): string | null {
  if (b.paymentMethod !== 'COD' || !Array.isArray(b.lines)) return null;
  const total = b.lines.reduce((sum: number, l: unknown) => {
    const line = (l ?? {}) as Record<string, unknown>;
    return sum + Number(line.unitPrice) * Number(line.quantity ?? line.requestedQuantity);
  }, 0);
  return Number.isFinite(total) ? String(Math.round(total * 100) / 100) : null;
}

/** An import that created exactly one order shows its number; more are in the kept answer. */
function importedOrderNumber(data: Record<string, unknown>): unknown {
  const list = data.createdOrderNumbers;
  return Array.isArray(list) && list.length === 1 ? list[0] : null;
}

/**
 * D-167: the currency an order arrived with, or 'none', so that later nobody has to guess what a shop's 45 meant.
 * Read from the kept body, so it is there for older orders too. Import files say it in the file, not in the body.
 */
export function intakeCurrency(channel: string, body: unknown): string | null {
  if (!['api', 'client_form', 'admin_form'].includes(channel) || !body || typeof body !== 'object') return null;
  const sent = (body as Record<string, unknown>).currency;
  if (sent === undefined || sent === null || (typeof sent === 'string' && sent.trim() === '')) return 'none';
  const known = parseOrderCurrency(sent);
  return known ? outsideCode(known) : str(sent, 16);
}

/** Order facts read from what was sent (for the list and search) and from the answer. */
export function intakeOrderFacts(body: unknown, response: unknown) {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const data = ((response as { data?: unknown } | null)?.data ?? null) as Record<string, unknown> | null;
  const error = ((response as { error?: unknown } | null)?.error ?? null) as Record<string, unknown> | null;
  const orderId = data && typeof data.id === 'string' ? data.id : null;
  return {
    recipientName: str(b.recipientName, 500),
    recipientPhone: str(b.recipientPhone, 80),
    // The API sends no codAmount: the COD of a COD order is its lines total.
    codAmount: str(b.codAmount ?? data?.codAmount ?? codFromLines(b), 40),
    externalOrderId: str(b.externalOrderId ?? b.clientReference, 200),
    omsOrderId: orderId && /^[0-9a-f-]{36}$/i.test(orderId) ? orderId : null,
    orderNumber: data ? str(data.orderNumber ?? importedOrderNumber(data), 40) : null,
    errorCode: error ? str(error.code, 64) : null,
    errorMessage: str(error ? error.message : importSummary(data), 4000),
    errorFields: error && error.fields && typeof error.fields === 'object' ? (error.fields as Record<string, string>) : null,
  };
}
