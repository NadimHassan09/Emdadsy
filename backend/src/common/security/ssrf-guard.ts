import { BadRequestException } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** True for loopback / private / link-local / unspecified / multicast / CGNAT addresses (IPv4 and IPv6). */
export function isBlockedAddress(address: string): boolean {
  const addr = address.replace(/^\[|\]$/g, '').split('%')[0];
  const version = isIP(addr);
  if (version === 4) {
    const [a, b] = addr.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  if (version === 6) {
    const lower = addr.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (/^f[cd]/.test(lower)) return true; // fc00::/7
    if (/^fe[89ab]/.test(lower)) return true; // fe80::/10
    if (lower.startsWith('ff')) return true; // multicast
    const dotted = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (dotted) return isBlockedAddress(dotted[1]);
    const hex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const hi = parseInt(hex[1], 16);
      const lo = parseInt(hex[2], 16);
      return isBlockedAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return false;
  }
  return true; // not an IP: treat as blocked
}

export type SsrfShapeResult = { ok: true; url: URL } | { ok: false; reason: string };

/** Shape-only check (no DNS): https (unless allowHttp), no credentials, no localhost / private literal IP. */
export function checkOutboundUrlShape(raw: string, opts: { allowHttp?: boolean } = {}): SsrfShapeResult {
  let url: URL;
  try {
    url = new URL(String(raw ?? '').trim());
  } catch {
    return { ok: false, reason: 'Enter a valid URL.' };
  }
  const okProto = url.protocol === 'https:' || (opts.allowHttp === true && url.protocol === 'http:');
  if (!okProto) return { ok: false, reason: 'The URL must start with https://.' };
  if (url.username || url.password) {
    return { ok: false, reason: 'The URL must not contain a user name or password.' };
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { ok: false, reason: 'The URL must point to a public server (localhost and internal hosts are not allowed).' };
  }
  if (isIP(host) && isBlockedAddress(host)) {
    return { ok: false, reason: 'The URL must point to a public server (private, loopback and link-local addresses are not allowed).' };
  }
  return { ok: true, url };
}

/**
 * Full SSRF guard: shape check plus DNS resolution; every resolved address must be public.
 * Throws 400 with a clear message.
 */
export async function assertSafeOutboundUrl(
  raw: string,
  opts: { allowHttp?: boolean; resolver?: (host: string) => Promise<{ address: string }[]> } = {},
): Promise<URL> {
  const shape = checkOutboundUrlShape(raw, opts);
  if (!shape.ok) throw new BadRequestException(shape.reason);
  const host = shape.url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return shape.url;
  let addresses: { address: string }[];
  try {
    addresses = await (opts.resolver ?? ((h: string) => lookup(h, { all: true })))(host);
  } catch {
    throw new BadRequestException('The URL host could not be resolved.');
  }
  if (!addresses.length || addresses.some((a) => isBlockedAddress(a.address))) {
    throw new BadRequestException('The URL resolves to a private or internal network address, which is not allowed.');
  }
  return shape.url;
}
