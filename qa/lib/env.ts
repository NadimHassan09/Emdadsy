/**
 * Environment contract. NOTHING secret is stored in the repo: credentials come from env vars set by
 * the person who runs the suite. A test whose credentials are missing is reported BLOCKED(reason),
 * never silently passed.
 *
 *   QA_ADMIN_URL    default https://staging-admin.emdadsy.com
 *   QA_CLIENT_URL   default https://staging-client.emdadsy.com
 *   QA_API_URL      default http://127.0.0.1:3001/api   (set to https://staging-admin.emdadsy.com/api off the VPS)
 *   QA_IGNORE_TLS   "1" only for the staging self-signed cert
 *   QA_<ROLE>_EMAIL / QA_<ROLE>_PASSWORD   ROLE in SUPERADMIN, OPERATOR, ACCOUNTANT, MANAGER, CLIENTADMIN, CLIENTSTAFF, CLIENTB
 *   QA_PRODUCTION_GUARD  automatic: refuses any URL that is not a staging host
 */

// Optional local file qa/.env.qa (KEY=VALUE per line). Git-ignored via ".env.*". Real env vars win.
import * as _fs from 'fs';
import * as _path from 'path';
try {
  const f = _path.resolve(__dirname, '../.env.qa');
  if (_fs.existsSync(f)) {
    for (const line of _fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*(QA_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
} catch { /* ignore */ }
export const ADMIN_URL = process.env.QA_ADMIN_URL ?? 'https://staging-admin.emdadsy.com';
export const CLIENT_URL = process.env.QA_CLIENT_URL ?? 'https://staging-client.emdadsy.com';
export const API_URL = (process.env.QA_API_URL ?? 'http://127.0.0.1:3001/api').replace(/\/$/, '');
export const IGNORE_TLS = process.env.QA_IGNORE_TLS === '1';

/** Hard stop: the suite must never run against production. */
export function assertStagingOnly(): void {
  for (const u of [ADMIN_URL, CLIENT_URL, API_URL]) {
    const host = new URL(u).hostname;
    const ok = host === '127.0.0.1' || host === 'localhost' || /(^|[.-])staging([.-]|$)/.test(host);
    if (!ok) throw new Error(`REFUSING to run: ${u} does not look like staging (production is never tested).`);
  }
}

export type Role =
  | 'SUPERADMIN' | 'OPERATOR' | 'ACCOUNTANT' | 'MANAGER'
  | 'CLIENTADMIN' | 'CLIENTSTAFF' | 'CLIENTB';

export function creds(role: Role): { email: string; password: string } | null {
  const email = process.env[`QA_${role}_EMAIL`];
  const password = process.env[`QA_${role}_PASSWORD`];
  return email && password ? { email, password } : null;
}
