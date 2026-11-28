import { test, expect, type APIRequestContext } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { newApi, login, auth, fillPath, ZERO_UUID } from '../../lib/api';
import { note, blocked } from '../../lib/tags';

type EP = { id: string; module: string; method: string; path: string; realm: 'admin' | 'client'; public: boolean; guards: string[]; params: string[] };
const EPS: EP[] = JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/endpoints.json'), 'utf8'));

/**
 * NEVER executed with a valid token on a mutating route (could change data / call carriers):
 * carrier shipment creation, backup restore/reset, webhooks, password flows, bulk operations on live carriers.
 */
const DENY = /(factory-reset|\/restore|webhook|forgot|reset-password|\/shipments?\b|bulk-ship|register|disconnect|test-connection|retention\/run|cleanup)/i;
const safeAuthed = (e: EP) => e.method === 'GET' && !DENY.test(e.path);
const url = (p: string) => p.replace(/^\//, '');

async function call(api: APIRequestContext, e: EP, headers: Record<string, string>, query = '') {
  const p = url(fillPath(e.path)) + query;
  for (let i = 0; i < 4; i++) {
    const r = await api.fetch(p, { method: e.method, headers, data: ['GET', 'HEAD'].includes(e.method) ? undefined : {}, maxRedirects: 0 });
    if (r.status() !== 429) return r;
    await new Promise((x) => setTimeout(x, 1200 * (i + 1)));
  }
  return api.fetch(p, { method: e.method, headers });
}

// ---- EP-01 unauthenticated: every route must reject (401/403) unless it is a documented public route ----
test.describe('EP-01 unauthenticated access', () => {
  for (const e of EPS) {
    if (DENY.test(e.path)) continue;
    test(`[EP-01-${e.id}] ${e.method} ${e.path} without token @blocking @P0`, async () => {
      note('C: global JwtAuthGuard / realm guards', e.public ? 'public route: never 5xx' : '401 or 403, never 2xx/5xx');
      const api = await newApi();
      const r = await call(api, e, {});
      if (e.public) {
        // 503 is the documented 'Google … is not configured' answer while the Google UI flag is off (D: GOOGLE_AUTH_UI_ENABLED=false)
        const okNotConfigured = r.status() === 503 && /google/i.test(e.path);
        expect(okNotConfigured || r.status() < 500, `public route status ${r.status()}`).toBeTruthy();
      }
      else expect([401, 403], `status ${r.status()}`).toContain(r.status());
    });
  }
});

// ---- tokens are acquired lazily, once per worker ----
const tokens: Record<string, string | null> = {};
async function tok(api: APIRequestContext, role: 'SUPERADMIN' | 'CLIENTADMIN' | 'OPERATOR') {
  if (!(role in tokens)) tokens[role] = await login(api, role);
  return tokens[role];
}

// ---- EP-02 authenticated GET with unknown ids and junk queries: 4xx not 5xx ----
test.describe('EP-02 robustness (super admin / client admin, GET only)', () => {
  for (const e of EPS.filter(safeAuthed)) {
    const role = e.realm === 'client' ? 'CLIENTADMIN' : 'SUPERADMIN';
    test(`[EP-02-${e.id}] ${e.path} unknown id + junk query @blocking @P1`, async () => {
      note('C: validation pipes', 'status < 500 for zero-uuid params and junk paging');
      const api = await newApi();
      const t = await tok(api, role);
      if (!t) blocked(`QA_${role}_* not set`);
      const r = await call(api, e, auth(t!), e.params.length ? '' : '?page=-1&limit=999999&sort=%27%3B--&q=%00');
      expect(r.status(), `${e.method} ${e.path} → ${r.status()}`).toBeLessThan(500);
    });
  }
});

// ---- EP-03 cross-realm isolation: a client token must never open admin routes and vice versa ----
test.describe('EP-03 cross-realm', () => {
  for (const e of EPS.filter((x) => safeAuthed(x) && !x.public)) {
    const [holder, role] = e.realm === 'admin' ? ['client token on admin route', 'CLIENTADMIN'] as const : ['admin token on client route', 'SUPERADMIN'] as const;
    test(`[EP-03-${e.id}] ${holder}: ${e.path} @blocking @P0`, async () => {
      note('S: tenant/realm separation (09)', '401 or 403');
      const api = await newApi();
      const t = await tok(api, role);
      if (!t) blocked(`QA_${role}_* not set`);
      const r = await call(api, e, auth(t!));
      expect([401, 403], `status ${r.status()}`).toContain(r.status());
    });
  }
});

// ---- EP-04 RBAC: warehouse operator must be refused on super-admin / internal-admin guarded routes ----
test.describe('EP-04 operator RBAC', () => {
  for (const e of EPS.filter((x) => safeAuthed(x) && x.realm === 'admin' && x.guards.some((g) => /SuperAdminGuard|InternalAdminGuard/.test(g)))) {
    test(`[EP-04-${e.id}] operator on ${e.guards.join('+')} ${e.path} @blocking @P0`, async () => {
      note('C: guard decorator on controller; A-06 role scopes', '403');
      const api = await newApi();
      const t = await tok(api, 'OPERATOR');
      if (!t) blocked('QA_OPERATOR_* not set');
      const r = await call(api, e, auth(t!));
      expect([401, 403], `status ${r.status()}`).toContain(r.status());
    });
  }
});
