import { execFileSync } from 'node:child_process';
import type { APIRequestContext } from '@playwright/test';
import { newApi, login, auth, itemsOf, unwrap } from '../../lib/api';
import { blocked } from '../../lib/tags';
import type { Role } from '../../lib/env';

export const num = (v: unknown) => Number(String(v ?? '0'));
export { itemsOf, unwrap, auth };

const tokens = new Map<Role, string | null>();
/** Logged-in API context for a role; BLOCKED (never pass) when QA_<ROLE>_* is not set. */
export async function as(role: Role): Promise<{ api: APIRequestContext; h: Record<string, string>; token: string }> {
  const api = await newApi();
  if (!tokens.has(role)) tokens.set(role, await login(api, role));
  const t = tokens.get(role);
  if (!t) blocked(`QA_${role}_EMAIL/PASSWORD not set`);
  return { api, h: auth(t!), token: t! };
}

export async function list(api: APIRequestContext, h: Record<string, string>, path: string): Promise<any[]> {
  const r = await api.get(path, { headers: h });
  if (r.status() >= 400) return [];
  return itemsOf(unwrap(await r.json().catch(() => ({}))));
}

/** The QA tenant company (admin side). Env QA_COMPANY_ID wins; else first company whose name starts with "QA". */
export async function qaCompany(api: APIRequestContext, h: Record<string, string>): Promise<string> {
  if (process.env.QA_COMPANY_ID) return process.env.QA_COMPANY_ID;
  const c = (await list(api, h, 'companies')).find((x) => /^qa\b|^qa[-_ ]/i.test(String(x.name ?? '')));
  if (!c) blocked('no QA- test company found; set QA_COMPANY_ID');
  return c.id;
}

/** Optional direct SQL (read-only) through psql. QA_DATABASE_URL must point at STAGING and ideally a read-only role. The URL is never printed. */
export const hasSql = () => !!process.env.QA_DATABASE_URL;
export function sql(q: string): string[][] {
  const url = process.env.QA_DATABASE_URL;
  if (!url) blocked('QA_DATABASE_URL not set (read-only staging DB role needed for SQL assertions)');
  if (!/^\s*(select|with)\b/i.test(q)) throw new Error('QA sql() is read-only');
  try {
    const out = execFileSync('psql', [url!, '-X', '-At', '-F', '|', '-c', q], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });
    return out.split('\n').filter(Boolean).map((l) => l.split('|'));
  } catch (e: any) {
    throw new Error(`psql failed: ${String(e.stderr ?? e.message).split('\n')[0].replace(/postgres(ql)?:\/\/\S+/g, '<url>')}`);
  }
}

export const noFixture = (what: string): never => blocked(`needs QA fixture factory (QA- company/product/stock): ${what}`);
export const noFeature = (what: string): never => blocked(`feature missing: ${what}`);
/** No secret, stack, SQL or internal path in an error body. */
export const LEAK_RE = /(\bat\s+\S+\s+\(\/|node_modules|PrismaClient|prisma\.|invalid `|SELECT\s.+\sFROM|postgres(ql)?:\/\/|password\s*[:=]|secret\s*[:=]|ECONNREFUSED)/i;
