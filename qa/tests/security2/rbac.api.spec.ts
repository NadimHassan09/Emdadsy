import { chromium } from '@playwright/test';
import {
  test, expect, newApi, creds, note, blocked, hit, data, need, clientMe, adminMe, ZERO_UUID, EPS, DENY, fillPath, qaTag,
  createQaSystemUser, removeQaUser, loginRaw, itemsOf, type EP, type Role,
} from './_kit';
import { ADMIN_URL, IGNORE_TLS } from '../../lib/env';

// covers: SEC-RBAC-001, SEC-RBAC-002, SEC-RBAC-003, SEC-RBAC-004, SEC-RBAC-005, SEC-RBAC-006, SEC-RBAC-007, SEC-RBAC-008, SEC-RBAC-020
const ROLES: Role[] = ['SUPERADMIN', 'OPERATOR', 'ACCOUNTANT', 'MANAGER', 'CLIENTADMIN', 'CLIENTSTAFF'];
const isCl = (r: Role) => r.startsWith('CLIENT');
const ADMIN_TIER: Role[] = ['SUPERADMIN', 'MANAGER'];          // InternalAdminGuard (backend/src/common/auth/internal-admin.guard.ts)
const DENY_STATUS = [401, 403];

/** Deterministic sample: ≤ 5 safe GETs per module + every SuperAdmin/InternalAdmin-guarded GET + all /finance GETs. */
function sample(): EP[] {
  const ok = (e: EP) => e.method === 'GET' && !e.public && !DENY.test(e.path)
    && !/export|pdf|download|google|waybill|labels|\/ops\/health|^\/v1\/|^\/backups\/:id|logo|avatar/.test(e.path);
  const all = EPS.filter(ok);
  const per: Record<string, number> = {};
  const out: EP[] = [];
  for (const e of all) {
    const k = `${e.realm}/${e.module}`;
    const must = e.guards.includes('SuperAdminGuard') || e.guards.includes('InternalAdminGuard') || /^\/finance/.test(e.path);
    per[k] = (per[k] ?? 0) + 1;
    if (must || per[k] <= 5) out.push(e);
  }
  return out;
}
/** Expected verdict for (endpoint, role): 'deny' | 'allow' (guard-wise reachable) | 'any' (not asserted, only never-5xx). */
function verdict(e: EP, role: Role): 'deny' | 'allow' | 'any' {
  if (e.realm === 'client') return isCl(role) ? 'any' : 'deny';
  if (isCl(role)) return 'deny';
  if (e.guards.includes('SuperAdminGuard')) return role === 'SUPERADMIN' ? 'allow' : 'deny';
  // Finance READS are deliberately open to finance(accountant)/viewer for UI navigation (rbac-policy.canAccessFinanceRoute); writes stay internal-admin only.
  if (/^\/finance/.test(e.path)) return role === 'OPERATOR' ? 'deny' : 'any';
  if (e.guards.includes('InternalAdminGuard')) return ADMIN_TIER.includes(role) ? 'allow' : 'deny';
  return 'any';
}

test.describe('SEC-RBAC-001 matrix: sampled endpoint × role (GET, safe)', () => {
  for (const role of ROLES) {
    test(`[SEC-RBAC-001-${role}] ${role}: no forbidden 2xx, no authorised 401/403, never 5xx @blocking @P0`, async ({}, testInfo) => {
      note('S: 09 SEC-RBAC-001; C: SuperAdminGuard / InternalAdminGuard (super_admin+wh_manager) / JwtClientAuthGuard realm split', 'deny cells 401/403; allow cells not 401/403; no cell ≥ 500', ['A: QA_MANAGER = wh_manager, QA_ACCOUNTANT = finance, QA_OPERATOR = wh_operator', 'A: sampled subset of 594 (full 5,940-call matrix is the nightly job; this keeps under the 120 req/min throttle)']);
      if (!creds(role)) blocked(`QA_${role}_* not set`);
      test.setTimeout(480_000);
      const t = (await need(role))[role];
      const api = await newApi();
      const rows: string[] = ['id,method,path,expected,status'];
      const bad: string[] = [];
      for (const e of sample()) {
        const exp = verdict(e, role);
        const r = await hit(api, 'GET', fillPath(e.path), { token: t, retry429: true });
        rows.push(`${e.id},${e.method},${e.path},${exp},${r.status}`);
        if (r.status >= 500) bad.push(`5xx ${e.path} → ${r.status}`);
        else if (r.status === 429) continue; // throttled: inconclusive, not a verdict
        else if (exp === 'deny' && !DENY_STATUS.includes(r.status)) bad.push(`FORBIDDEN-ALLOWED ${e.path} → ${r.status}`);
        else if (exp === 'allow' && DENY_STATUS.includes(r.status)) bad.push(`ALLOWED-DENIED ${e.path} → ${r.status}`);
      }
      await testInfo.attach(`rbac-matrix-${role}.csv`, { body: rows.join('\n'), contentType: 'text/csv' });
      expect(bad, `${bad.length} matrix violations`).toEqual([]);
    });
  }
});

/** UI route → backing API GET + roles the UI lets in (frontend/src/lib/rbac.ts, internal roles). */
const UI: Array<{ route: string; api: string; ui: Role[] }> = [
  { route: '/clients', api: 'companies', ui: ['SUPERADMIN', 'MANAGER'] },
  { route: '/forms', api: 'forms', ui: ['SUPERADMIN', 'MANAGER'] },
  { route: '/users/warehouse_users', api: 'users', ui: ['SUPERADMIN', 'MANAGER'] },
  { route: '/backups', api: 'backups', ui: ['SUPERADMIN', 'MANAGER'] },
  { route: '/shipping/companies', api: 'shipping/providers', ui: ['SUPERADMIN', 'MANAGER'] },
  { route: '/shipping/fee-rates', api: 'shipping/fee-rates', ui: ['SUPERADMIN', 'MANAGER'] },
  { route: '/finance/overview', api: 'finance/overview', ui: ['SUPERADMIN', 'MANAGER', 'ACCOUNTANT'] },
  { route: '/billing/plans', api: 'billing/plans', ui: ['SUPERADMIN', 'MANAGER', 'ACCOUNTANT'] },
  { route: '/audit-logs', api: 'audit-logs', ui: ['SUPERADMIN', 'MANAGER', 'ACCOUNTANT'] },
  { route: '/products', api: 'products', ui: ['SUPERADMIN', 'MANAGER', 'OPERATOR'] },
  { route: '/tasks', api: 'tasks', ui: ['SUPERADMIN', 'MANAGER', 'OPERATOR'] },
  { route: '/cycle-count', api: 'cycle-count/sessions', ui: ['SUPERADMIN', 'MANAGER', 'OPERATOR'] },
  { route: '/dashboard/overview', api: 'dashboard/overview', ui: ['SUPERADMIN', 'MANAGER', 'OPERATOR', 'ACCOUNTANT'] },
];

test.describe('SEC-RBAC-002/003 UI routes and UI↔API parity', () => {
  test('[SEC-RBAC-002] UI routes × roles by direct URL: forbidden routes redirect/403 and fetch no forbidden API data @nonblocking @P1', async () => {
    note('S: 09 SEC-RBAC-002; C: frontend/src/lib/rbac.ts canAccessPath', 'for roles OPERATOR and ACCOUNTANT: restricted routes are not rendered and the guarded API is not fetched with 2xx', ['A: needs Chromium + reachable admin URL (QA_ADMIN_URL, QA_IGNORE_TLS=1 for self-signed)']);
    test.setTimeout(240_000);
    const results: string[] = [];
    for (const r of ['OPERATOR', 'ACCOUNTANT'] as Role[]) if (!creds(r)) blocked(`QA_${r}_* not set`);
    let browser;
    try { browser = await chromium.launch(); } catch { blocked('Chromium not available on this machine'); }
    try {
      for (const role of ['OPERATOR', 'ACCOUNTANT'] as Role[]) {
        const c = creds(role);
        if (!c) { results.push(`${role}: BLOCKED (no creds)`); continue; }
        const ctx = await browser!.newContext({ ignoreHTTPSErrors: IGNORE_TLS });
        const page = await ctx.newPage();
        try {
          await page.goto(`${ADMIN_URL}/login`, { timeout: 20_000 });
        } catch { await ctx.close(); blocked(`${ADMIN_URL} unreachable from this machine`); }
        await page.locator('input[type="email"]').first().fill(c.email);
        await page.locator('input[type="password"]').first().fill(c.password);
        await page.locator('button[type="submit"]').first().click();
        await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 });
        for (const row of UI.filter((r) => !r.ui.includes(role))) {
          const got2xx: string[] = [];
          const onResp = (resp: any) => { try { const u = new URL(resp.url()); if (u.pathname.replace(/^\/api\//, '').startsWith(row.api) && resp.status() < 300) got2xx.push(u.pathname); } catch { /* */ } };
          page.on('response', onResp);
          await page.goto(`${ADMIN_URL}${row.route}`, { waitUntil: 'networkidle', timeout: 25_000 }).catch(() => undefined);
          await page.waitForTimeout(800);
          page.off('response', onResp);
          const stayed = new URL(page.url()).pathname.startsWith(row.route);
          const body = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
          const showsDenied = /forbidden|not authori[sz]ed|access denied|403|غير مصرح|ليس لديك/.test(body);
          if (stayed && !showsDenied) results.push(`${role} ${row.route}: page rendered (no redirect / no denial text)`);
          if (got2xx.length) results.push(`${role} ${row.route}: forbidden API answered 2xx (${got2xx[0]})`);
        }
        await ctx.close();
      }
    } finally { await browser?.close(); }
    expect(results, 'UI route guard violations').toEqual([]);
  });

  for (const role of ['OPERATOR', 'ACCOUNTANT', 'MANAGER'] as Role[]) {
    test(`[SEC-RBAC-003-${role}] UI↔API parity for ${role}: what the UI hides the API refuses; what the UI shows the API serves @nonblocking @P1`, async () => {
      note('S: 09 SEC-RBAC-003', 'UI hidden ⇒ API 401/403; UI shown ⇒ API not 401/403', ['A: finance role sees /finance/overview in the UI while the backend uses InternalAdminGuard (super_admin+wh_manager only) — expected to surface as ALLOWED-IN-UI/DENIED-BY-API']);
      if (!creds(role)) blocked(`QA_${role}_* not set`);
      const t = (await need(role))[role];
      const api = await newApi();
      const hiddenButOpen: string[] = [], shownButDenied: string[] = [];
      for (const row of UI) {
        const r = await hit(api, 'GET', row.api, { token: t });
        const uiAllows = row.ui.includes(role);
        if (r.status >= 500) { hiddenButOpen.push(`5xx ${row.api}`); continue; }
        if (!uiAllows && !DENY_STATUS.includes(r.status) && r.status !== 429) hiddenButOpen.push(`${row.api} → ${r.status} (UI hides ${row.route})`);
        if (uiAllows && DENY_STATUS.includes(r.status)) shownButDenied.push(`${row.api} → ${r.status} (UI shows ${row.route})`);
      }
      test.info().annotations.push({ type: 'parity-table', description: JSON.stringify({ hiddenButOpen, shownButDenied }).slice(0, 900) });
      expect({ hiddenButOpen, shownButDenied }).toEqual({ hiddenButOpen: [], shownButDenied: [] });
    });
  }
});

test.describe('SEC-RBAC privilege escalation and role scopes', () => {
  test('[SEC-RBAC-004] escalation: wh_manager cannot create super_admin / peer admin, nobody edits own role, client_staff blocked from client_admin-only routes @blocking @P0', async () => {
    note('S: 09 SEC-RBAC-004; C: rbac.ts canCreateTargetRole (strictly lower rank)', 'manager→super_admin 403; manager PATCH own role 403; staff GET /client/apis & /client/webhooks 403; staff POST /client/apis 403', ['A: a 2xx is a defect AND is cleaned up by the test']);
    const tk = await need('SUPERADMIN', 'MANAGER', 'CLIENTSTAFF', 'CLIENTADMIN');
    const api = await newApi();
    const made: string[] = [];
    try {
      for (const role of ['super_admin', 'admin'] as const) {
        const email = `${qaTag('qa-esc').toLowerCase()}@example.invalid`;
        const r = await hit(api, 'POST', 'users', { token: tk.MANAGER, data: { kind: 'system', email, fullName: 'QA Escalation Probe', password: 'Qa!Escalate-12345', systemRole: role } });
        if (r.status < 300) made.push((data(r)?.id ?? data(r)?.user?.id) as string);
        expect(DENY_STATUS, `manager creating systemRole=${role} → ${r.status}`).toContain(r.status);
      }
      const me = await adminMe(api, tk.MANAGER);
      if (me.id) {
        const r = await hit(api, 'PATCH', `users/${me.id}`, { token: tk.MANAGER, data: { systemRole: 'super_admin' } });
        expect([...DENY_STATUS, 400], `manager editing own role → ${r.status}`).toContain(r.status); // 400 = validation refusal, role is verified unchanged below
        const after = await adminMe(api, tk.MANAGER);
        expect(after.role, 'role changed!').toBe(me.role);
      }
      for (const [m, p] of [['GET', 'client/apis'], ['GET', 'client/webhooks']] as const) {
        const r = await hit(api, m, p, { token: tk.CLIENTSTAFF });
        expect(DENY_STATUS, `client_staff ${m} ${p} → ${r.status}`).toContain(r.status);
      }
      const k = await hit(api, 'POST', 'client/apis', { token: tk.CLIENTSTAFF, data: { name: qaTag('QA-esc'), scope: 'oms' } });
      if (k.status < 300) { const id = data(k)?.id; if (id) await hit(api, 'POST', `client/apis/${id}/revoke`, { token: tk.CLIENTADMIN, data: {} }); }
      expect(DENY_STATUS, `client_staff creating an API key → ${k.status}`).toContain(k.status);
      const pay = await hit(api, 'POST', 'client/finances/payouts/request', { token: tk.CLIENTSTAFF, data: { amount: 1000000 } });
      expect([400, 401, 403], `client_staff payout request → ${pay.status} (400 = validation only; 403 expected)`).toContain(pay.status);
      expect(pay.status, 'client_staff must not pass the role gate on payouts').not.toBe(400);
    } finally { for (const id of made.filter(Boolean)) await removeQaUser(api, tk.SUPERADMIN, id); }
  });

  test('[SEC-RBAC-005] custom role: permissions are enforced per module and take effect without re-login @nonblocking @P2', async () => {
    note('S: 09 SEC-RBAC-005; C: users.service custom roles', 'role assignable to a user and enforced');
    const { SUPERADMIN: sa } = await need('SUPERADMIN');
    const api = await newApi();
    const role = await hit(api, 'POST', 'users/custom-roles', { token: sa, data: { name: qaTag('QA custom role'), description: 'QA probe', permissions: [{ module: 'inventory', action: 'read', allowed: true }] } });
    const id = data(role)?.id as string | undefined;
    try {
      expect(role.status, 'custom role CRUD').toBeLessThan(300);
      const up = await hit(api, 'PATCH', `users/custom-roles/${id}`, { token: sa, data: { name: data(role).name, permissions: [] } });
      expect(up.status, 'permission removal persists').toBeLessThan(300);
    } finally { if (id) await hit(api, 'DELETE', `users/custom-roles/${id}`, { token: sa }); }
    blocked('feature missing: custom roles cannot be assigned to a user (no customRoleId in Create/UpdateUserDto) so per-module enforcement cannot be exercised');
  });

  test('[SEC-RBAC-006] finance data (carrier costs, margin, accounts) is refused to client roles and wh_operator @blocking @P0', async () => {
    note('S: 09 SEC-RBAC-006', '401/403 on finance/* GETs and carrier-costs for CLIENTADMIN, CLIENTSTAFF, OPERATOR');
    const tk = await need('CLIENTADMIN', 'CLIENTSTAFF', 'OPERATOR');
    const api = await newApi();
    const paths = ['finance/overview', 'finance/accounts', 'finance/transactions', 'finance/carrier-costs', 'finance/payouts', 'finance/cod', 'finance/float/in-transit', `shipping/orders/${ZERO_UUID}/carrier-costs`, `billing/charge-rules/${ZERO_UUID}`, 'billing/storage-usage'];
    const bad: string[] = [];
    for (const [role, t] of Object.entries(tk)) for (const p of paths) {
      const r = await hit(api, 'GET', p, { token: t });
      if (!DENY_STATUS.includes(r.status) && r.status !== 429) bad.push(`${role} ${p} → ${r.status}`);
    }
    expect(bad).toEqual([]);
  });

  test('[SEC-RBAC-007] viewer is read-only: every admin mutating route refuses a valid viewer token (guard fires before validation) @blocking @P1', async () => {
    note('S: 09 SEC-RBAC-007', 'POST/PATCH/PUT/DELETE with an empty body → 401/403 only (400/404 would mean the guard let a viewer through)', ['A: empty bodies/zero ids can never create data; destructive/auth/backup/notification routes excluded']);
    test.setTimeout(300_000);
    const { SUPERADMIN: sa } = await need('SUPERADMIN');
    const api = await newApi();
    const u = await createQaSystemUser(api, sa, 'viewer');
    if (!u.id) blocked(`could not create QA viewer (status ${u.status})`);
    try {
      const l = await loginRaw(api, u.email, u.password);
      const vt = data(l).access_token as string;
      const muts = EPS.filter((e) => e.realm === 'admin' && !e.public && e.method !== 'GET' && !DENY.test(e.path)
        && !/^\/(auth|backups|notifications|settings|integrations|forms|documents|realtime|cod\/status-by-scan)/.test(e.path) && !/export|import|read-all|pdf|waybill|instructions/.test(e.path)
        && !e.guards.includes('ApiKeyGuard'));
      const bad: string[] = [];
      for (const e of muts.slice(0, 120)) {
        const r = await hit(api, e.method, fillPath(e.path), { token: vt, data: {} });
        if (r.status === 429) continue;
        if (!DENY_STATUS.includes(r.status)) bad.push(`${e.method} ${e.path} → ${r.status}`);
      }
      expect(bad, `${bad.length} routes where a viewer passed the guard`).toEqual([]);
    } finally { await removeQaUser(api, sa, u.id); }
  });

  test('[SEC-RBAC-008] wh_operator: management routes refused, task execution reachable @blocking @P1', async () => {
    note('S: 09 SEC-RBAC-008; C: InternalAdminGuard', 'operator on InternalAdmin/SuperAdmin mutating routes (empty body) → 401/403; GET /tasks and /workers not refused');
    test.setTimeout(240_000);
    const { OPERATOR: ot } = await need('OPERATOR');
    const api = await newApi();
    const bad: string[] = [];
    const muts = EPS.filter((e) => e.realm === 'admin' && e.method !== 'GET' && (e.guards.includes('InternalAdminGuard') || e.guards.includes('SuperAdminGuard')) && !DENY.test(e.path) && !/^\/(auth|backups|integrations|settings)/.test(e.path));
    for (const e of muts) {
      const r = await hit(api, e.method, fillPath(e.path), { token: ot, data: {} });
      if (r.status !== 429 && !DENY_STATUS.includes(r.status)) bad.push(`${e.method} ${e.path} → ${r.status}`);
    }
    for (const p of ['tasks', 'workers']) {
      const r = await hit(api, 'GET', p, { token: ot });
      if ([401, 403].includes(r.status)) bad.push(`operator refused on its own area GET ${p} → ${r.status}`);
    }
    expect(bad).toEqual([]);
  });

  test('[SEC-RBAC-020] cross-realm user detail: admin sees no PII of a client user via /users/:id and client cannot read an admin user @blocking @P1', async () => {
    note('S: 09 SEC-RBAC-020 / V-038', 'no email/name in the error body either direction');
    const tk = await need('SUPERADMIN', 'CLIENTADMIN');
    const api = await newApi();
    const cm = await clientMe(api, tk.CLIENTADMIN);
    const am = await adminMe(api, tk.SUPERADMIN);
    if (!cm.id || !am.id) blocked('could not resolve ids from me()');
    const a = await hit(api, 'GET', `users/${cm.id}`, { token: tk.SUPERADMIN });
    if (cm.email) expect(a.text.includes(cm.email), `client user email shown under the warehouse path (status ${a.status})`).toBeFalsy();
    for (const p of [`users/${am.id}`, `users/${am.id}/worker-profile`, `client/users/${am.id}`]) {
      const b = await hit(api, 'GET', p, { token: tk.CLIENTADMIN });
      expect(b.status, p).toBeLessThan(500);
      if (am.email) expect(b.text.includes(am.email), `admin email visible to client at ${p}`).toBeFalsy();
      if (b.status !== 404) expect(DENY_STATUS, p).toContain(b.status);
    }
  });
});
