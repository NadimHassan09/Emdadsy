/**
 * D-148: one structured `api_refusal` log line per refused client API call (/api/v1/...), so the
 * next refusal can be diagnosed from the logs alone. It names the company, the API key id, the
 * endpoint, the error code, each field with its rule, and the client's own order reference.
 * It never carries the request body's personal data (name, phone, address) or any secret:
 * quoted input values, long digit runs and coordinates are masked.
 */

type RefusalRequest = {
  method?: string;
  originalUrl?: string;
  url?: string;
  user?: { companyId?: string | null } | null;
  apiCredential?: { id?: string; companyId?: string } | null;
  body?: unknown;
};

type RefusalBody = {
  success?: boolean;
  error: { code: string; message: string; fields?: Record<string, string> };
};

export type ApiRefusalLogRecord = {
  ts: string;
  level: 'warn';
  msg: 'api_refusal';
  requestId: string | null;
  method: string;
  endpoint: string;
  statusCode: number;
  code: string;
  companyId: string | null;
  apiCredentialId: string | null;
  externalOrderId: string | null;
  message: string;
  fields: Record<string, string> | null;
};

const SAFE_REFERENCE = /^[A-Za-z0-9_-]{1,80}$/;
const SKU_VALUE = /^[A-Za-z0-9._\-/ ]{1,80}$/;

/** Mask what could be the client's input: quoted values (except SKUs), phones, coordinates. */
export function maskRefusalText(text: string, keepQuotedSku = false): string {
  return String(text)
    .replace(/"([^"]*)"/g, (_m, inner: string) =>
      keepQuotedSku && SKU_VALUE.test(inner) ? `"${inner}"` : '"…"',
    )
    .replace(/-?\d+\.\d{3,}/g, '#')
    .replace(/\+?\d[\d\s-]{6,}\d/g, (m) => (/^\d{4}-\d{2}-\d{2}$/.test(m) ? m : '#'))
    .slice(0, 2000);
}

export function apiRefusalLogRecord(
  req: RefusalRequest,
  status: number,
  body: RefusalBody,
  requestId: string | null,
): ApiRefusalLogRecord | null {
  const rawPath = req.originalUrl ?? req.url ?? '';
  const endpoint = rawPath.split('?')[0] ?? '';
  if (!endpoint.startsWith('/api/v1/')) return null;
  if (status < 400 || status >= 500) return null;

  const rawRef =
    req.body && typeof req.body === 'object'
      ? (req.body as { externalOrderId?: unknown }).externalOrderId
      : undefined;
  const externalOrderId =
    typeof rawRef === 'string' && SAFE_REFERENCE.test(rawRef.trim()) ? rawRef.trim() : null;

  const fields = body.error.fields
    ? Object.fromEntries(
        Object.entries(body.error.fields).map(([field, rule]) => [
          field,
          maskRefusalText(rule, /sku/i.test(field)),
        ]),
      )
    : null;

  return {
    ts: new Date().toISOString(),
    level: 'warn',
    msg: 'api_refusal',
    requestId,
    method: req.method ?? 'HTTP',
    endpoint,
    statusCode: status,
    code: body.error.code,
    companyId: req.apiCredential?.companyId ?? req.user?.companyId ?? null,
    apiCredentialId: req.apiCredential?.id ?? null,
    externalOrderId,
    message: maskRefusalText(body.error.message),
    fields,
  };
}
