/**
 * Environment-neutral host helpers.
 *
 * Production and staging run the same code. Nothing here may hardcode a domain:
 * every host is derived from this environment's own `.env`
 * (`WEBHOOK_ALLOWED_HOSTS`, `CORS_ORIGINS`, `CLIENT_PORTAL_ORIGIN`).
 */

type Env = Record<string, string | undefined>;

function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function isPublicHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.localhost')) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return false; // IPv4
  if (h.includes(':')) return false; // IPv6
  return true;
}

function safeUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * Hosts that may receive carrier webhooks for THIS environment.
 * `WEBHOOK_ALLOWED_HOSTS` (comma-separated hostnames) wins; otherwise the public
 * https hostnames found in `CORS_ORIGINS` (admin + client of this environment).
 */
export function allowedWebhookHosts(env: Env = process.env): string[] {
  const explicit = splitList(env.WEBHOOK_ALLOWED_HOSTS).map((h) => h.toLowerCase());
  if (explicit.length) return [...new Set(explicit)];
  const hosts: string[] = [];
  for (const origin of splitList(env.CORS_ORIGINS)) {
    const u = safeUrl(origin);
    if (u && u.protocol === 'https:' && isPublicHostname(u.hostname)) hosts.push(u.hostname.toLowerCase());
  }
  return [...new Set(hosts)];
}

/** Returns an error message, or null when the URL is acceptable for this environment. */
export function validateWebhookUrl(
  webhookUrl: string,
  providerCode: string,
  hosts: string[] = allowedWebhookHosts(),
): string | null {
  const parsed = safeUrl(webhookUrl);
  if (!parsed) return 'Webhook URL is not valid.';
  if (parsed.protocol !== 'https:') return 'Webhook URL must use HTTPS.';
  if (!hosts.length) {
    return 'No webhook host is configured for this environment (set WEBHOOK_ALLOWED_HOSTS or CORS_ORIGINS).';
  }
  if (!hosts.includes(parsed.hostname.toLowerCase())) {
    return `Webhook URL host must be one of: ${hosts.join(', ')}.`;
  }
  const expectedPath = `/api/shipping/webhooks/${providerCode}`;
  if (parsed.pathname.replace(/\/+$/, '') !== expectedPath) {
    return `Webhook path must be ${expectedPath}.`;
  }
  return null;
}

/**
 * Public origin of the client portal for THIS environment (no trailing slash), or null.
 * `CLIENT_PORTAL_ORIGIN` / `CLIENT_PORTAL_URL`, else the CORS origin whose first host label
 * is `client` or ends with `-client`.
 */
export function clientPortalOrigin(env: Env = process.env): string | null {
  const explicit = (env.CLIENT_PORTAL_ORIGIN ?? env.CLIENT_PORTAL_URL)?.trim();
  if (explicit) return explicit.replace(/\/$/, '');
  for (const origin of splitList(env.CORS_ORIGINS)) {
    const u = safeUrl(origin);
    if (!u || !isPublicHostname(u.hostname)) continue;
    const label = u.hostname.split('.')[0].toLowerCase();
    if (label === 'client' || label.endsWith('-client')) return origin.replace(/\/$/, '');
  }
  return null;
}

/** Same-origin SPA host for a request host: `api.x`/`admin.x` → `client.x` (keeps any `<env>-` prefix). */
export function clientHostFromRequestHost(host: string): string {
  return host.replace(/^((?:[a-z0-9]+-)?)(?:api|admin)\./i, '$1client.');
}

/** Contact string for third-party User-Agent headers (e.g. Nominatim policy): first public host of this environment. */
export function userAgentContact(env: Env = process.env): string {
  return allowedWebhookHosts(env)[0] ?? 'emdadsy.com';
}
