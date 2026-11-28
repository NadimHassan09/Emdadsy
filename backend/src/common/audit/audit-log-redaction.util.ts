/** Normalised (lower-case, no `_`/`-`) key names that carry credentials. Substring match so clientSecret, webhookSecret, apiSecret, privateKey... are all covered. */
const SENSITIVE_KEY = /(password|passwd|passphrase|secret|token|authorization|jwt|apikey|privatekey|signingkey|accesskey|credential|cookie)/i;

const BEARER_RE = /bearer\s+[a-z0-9\-._~+/]+=*/gi;
const KV_SECRET_RE = /(password|token|secret|authorization|api[_-]?key)\s*[:=]\s*([^\s,;]+)/gi;

const MAX_DEPTH = 10;
const MAX_STRING = 4000;
const MAX_ARRAY = 200;

/** Recursively redact sensitive keys/values from audit JSON snapshots before API/export. */
export function redactAuditState(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return '[TRUNCATED_DEPTH]';

  if (value === null || value === undefined) return value;

  if (Array.isArray(value)) {
    const slice = value.slice(0, MAX_ARRAY);
    return slice.map((item) => redactAuditState(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const normalized = key.replace(/[_-]/g, '').toLowerCase();
      if (SENSITIVE_KEY.test(normalized)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactAuditState(child, depth + 1);
      }
    }
    return out;
  }

  if (typeof value === 'string') {
    let s = value;
    if (s.length > MAX_STRING) {
      s = `${s.slice(0, MAX_STRING)}…[TRUNCATED]`;
    }
    return s.replace(BEARER_RE, 'bearer [REDACTED]').replace(KV_SECRET_RE, '$1=[REDACTED]');
  }

  return value;
}

/**
 * Write-time variant: redacts credential keys/values but keeps the full structure
 * (no array/string/depth caps) so stored snapshots stay faithful apart from secrets.
 */
export function redactSecretsForStorage(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 40) return '[TRUNCATED_DEPTH]';
  if (Array.isArray(value)) return value.map((item) => redactSecretsForStorage(item, depth + 1));
  if (typeof value === 'object') {
    if (value instanceof Date) return value;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const normalized = key.replace(/[_-]/g, '').toLowerCase();
      out[key] = SENSITIVE_KEY.test(normalized) ? '[REDACTED]' : redactSecretsForStorage(child, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string') {
    return value.replace(BEARER_RE, 'bearer [REDACTED]').replace(KV_SECRET_RE, '$1=[REDACTED]');
  }
  return value;
}
