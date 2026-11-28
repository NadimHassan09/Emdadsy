import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import {
  test, expect, newApi, creds, note, blocked, hit, data, cookiePairs, cookieHeader, need, tokenFor, clientMe, adminMe, ZERO_UUID,
  createQaSystemUser, removeQaUser, loginRaw, qaTag, sleep, EPS, REPO, vpsOnly, itemsOf, auth,
} from './_kit';

// covers: SEC-AUT-003, SEC-AUT-006, SEC-AUT-007, SEC-AUT-008, SEC-AUT-012, SEC-AUT-013, SEC-AUT-014, SEC-AUT-015
// covers: SEC-OBS-05, SEC-OBS-06, SEC-OBS-07, SEC-OBS-09, SEC-OBS-10

/** A tracked env file is tolerated only when every key is a public build-time variable (VITE_*) — keys are read, values never printed. */
const publicOnlyEnv = (rel: string) => { try { const keys = fs.readFileSync(path.join(REPO, rel), 'utf8').split('\n').filter((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l)).map((l) => l.split('=')[0]); return keys.length > 0 && keys.every((k) => k.startsWith('VITE_')); } catch { return false; } };
const now = Math.floor(Date.now() / 1000);
const refreshOf = (p: Record<string, string>) => Object.fromEntries(Object.entries(p).filter(([k]) => /refresh/i.test(k)));

async function operatorLogin(remember = true) {
  const c = creds('OPERATOR');
  if (!c) blocked('QA_OPERATOR_* not set');
  const api = await newApi();
  const r = await loginRaw(api, c!.email, c!.password, { rememberMe: remember });
  return { r, cookies: cookiePairs(r), token: data(r)?.access_token as string | undefined, creds: c! };
}
/** every call uses a fresh context so the cookie jar cannot add cookies behind our back */
const refreshWith = async (ck: Record<string, string>) => hit(await newApi(), 'POST', 'auth/refresh', { headers: { Cookie: cookieHeader(ck) }, data: {}, retry429: false });

test.describe('SEC-AUT sessions / tokens / accounts', () => {
  test('[SEC-AUT-003] refresh token: rotation, replay of a consumed token is refused, garbage/no cookie refused @blocking @P0', async () => {
    note('S: 09 SEC-AUT-003; C: RefreshSessionService (one-time rotation + reuse detection)', 'rotation gives a new cookie; a token consumed two rotations ago → 401; no/garbage cookie → 401', ['A: replay window (grace) only covers the immediately previous JTI']);
    const { r, cookies } = await operatorLogin(true);
    const old = refreshOf(cookies);
    if (!Object.keys(old).length) blocked('login returned no refresh cookie (rememberMe not honoured?)');
    expect(r.status).toBe(200);
    const r1 = await refreshWith(old);
    expect(r1.status, 'first refresh').toBe(200);
    const c1 = refreshOf(cookiePairs(r1));
    expect(Object.values(c1)[0], 'refresh token must rotate').not.toBe(Object.values(old)[0]);
    const r2 = await refreshWith(c1);
    expect(r2.status, 'second refresh with rotated token').toBe(200);
    const replay = await refreshWith(old);
    expect(replay.status, 'replay of consumed refresh token must be refused').toBe(401);
    const c2 = refreshOf(cookiePairs(r2));
    const afterReuse = await refreshWith(c2);
    expect(afterReuse.status, 'reuse detection should revoke the whole family').toBe(401);
    for (const bad of [{}, { refresh_token: 'garbage' }, { refresh_token: 'a.b.c' }]) {
      expect((await refreshWith(bad as any)).status, JSON.stringify(Object.keys(bad))).toBe(401);
    }
  });

  test('[SEC-AUT-003-cross] a refresh cookie from the CLIENT realm cannot mint an admin session @blocking @P0', async () => {
    note('S: 09 SEC-AUT-003 cross-user/realm', '401');
    if (!creds('CLIENTSTAFF')) blocked('QA_CLIENTSTAFF_* not set');
    const c = creds('CLIENTSTAFF')!;
    const api = await newApi();
    const r = await hit(api, 'POST', 'client/auth/login', { data: { email: c.email, password: c.password, rememberMe: true } });
    const ck = refreshOf(cookiePairs(r));
    if (!Object.keys(ck).length) blocked('client login gave no refresh cookie');
    const adminRefresh = await refreshWith(ck);
    expect([400, 401, 403], `client refresh cookie on admin refresh → ${adminRefresh.status}`).toContain(adminRefresh.status);
  });

  test('[SEC-AUT-006] password reset: unknown vs known email identical, wrong-code attempts are limited, host header not reflected @nonblocking @P1', async () => {
    note('S: 09 SEC-AUT-006', 'same answer for any email; <= 12 wrong 6-digit codes on an unknown account never 5xx and a 429/423 appears OR all are identical 4xx; no evil host in body', ['A: TTL/single-use/token-in-log need a mailbox → covered by UAT-16 + source check below']);
    const api = await newApi();
    const unknown = `nobody-${Date.now()}@example.invalid`;
    const a = await hit(api, 'POST', 'auth/request-reset', { data: { email: unknown }, retry429: false });
    expect(a.status).toBeLessThan(500);
    const known = process.env.QA_OPERATOR_EMAIL;
    // known account only if env provides one; the request only sends a mail to the QA owner's own mailbox
    if (known) {
      const b = await hit(api, 'POST', 'auth/request-reset', { data: { email: known }, retry429: false });
      expect(b.status, 'status differs for existing vs unknown email (enumeration)').toBe(a.status);
      expect(b.json?.error?.message ?? b.json?.message).toBe(a.json?.error?.message ?? a.json?.message);
    }
    const evil = await hit(api, 'POST', 'auth/request-reset', { headers: { Host: 'evil.example', 'X-Forwarded-Host': 'evil.example' }, data: { email: unknown }, retry429: false });
    expect(evil.status).toBeLessThan(500);
    expect(evil.text).not.toMatch(/evil\.example/);
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await hit(api, 'POST', 'auth/reset-password', { data: { email: unknown, code: String(100000 + i * 7919).slice(0, 6), newPassword: 'Qa!Never-Used-1' }, retry429: false });
      codes.push(r.status);
    }
    expect(codes.every((c) => c < 500), `statuses ${[...new Set(codes)]}`).toBeTruthy();
    expect(new Set(codes).size === 1 || codes.some((c) => c === 429 || c === 423), `inconsistent statuses ${codes}`).toBeTruthy();
  });

  test('[SEC-AUT-006-src] reset code is generated with a CSPRNG and has an expiry + attempt counter (source check) @nonblocking @P2', async () => {
    note('S: 09 SEC-AUT-006 entropy/TTL; C: password-reset service', 'randomInt/crypto used, no Math.random; ttl and attempts present');
    vpsOnly();
    const hits = execSync(`grep -rIl "class PasswordResetService" backend/src --include=*.ts | head -3`, { cwd: REPO, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
    if (!hits.length) blocked('PasswordResetService source not found');
    const src = hits.map((f) => fs.readFileSync(path.join(REPO, f), 'utf8')).join('\n');
    expect(src, 'weak RNG for reset code').not.toMatch(/Math\.random\(/);
    expect(src, 'no CSPRNG for reset code').toMatch(/randomInt|randomBytes|crypto/);
    expect(src, 'no expiry on reset code').toMatch(/expires|expiresAt|ttl|TTL/i);
    expect(src, 'no attempt limit on reset code').toMatch(/attempt/i);
  });

  test('[SEC-AUT-007] password policy: weak/short rejected, wrong current password refused, new password invalidates the old session, bcrypt/argon cost @blocking @P1', async () => {
    note('S: 09 SEC-AUT-007', 'short pwd → 400; wrong current → 4xx; after change old access token → 401; hash cost >= 10', ['A: tokenVersion bump invalidates other sessions (auth.service L524)']);
    const { SUPERADMIN: sa } = await need('SUPERADMIN');
    const api = await newApi();
    const u = await createQaSystemUser(api, sa, 'viewer');
    if (!u.id) blocked(`could not create QA user (status ${u.status})`);
    try {
      const l = await loginRaw(api, u.email, u.password);
      expect(l.status, 'login of freshly created QA user').toBe(200);
      const t1 = data(l).access_token as string;
      const weak = await hit(api, 'POST', 'auth/change-password', { token: t1, data: { currentPassword: u.password, newPassword: '1234567' } });
      expect(weak.status, 'password shorter than 8 must be rejected').toBe(400);
      const wrong = await hit(api, 'POST', 'auth/change-password', { token: t1, data: { currentPassword: 'definitely-wrong', newPassword: 'Qa!NewPass-12345' } });
      expect([400, 401, 403], `wrong current password → ${wrong.status}`).toContain(wrong.status);
      const okChange = await hit(api, 'POST', 'auth/change-password', { token: t1, data: { currentPassword: u.password, newPassword: 'Qa!NewPass-12345' } });
      expect(okChange.status, 'valid change').toBeLessThan(300);
      const old = await hit(api, 'GET', 'auth/me', { token: t1 });
      expect(old.status, 'pre-change access token must stop working (session invalidation on password change)').toBe(401);
      const oldPwd = await loginRaw(api, u.email, u.password);
      expect([400, 401, 403]).toContain(oldPwd.status);
    } finally { await removeQaUser(api, sa, u.id); }
    vpsOnly();
    const src = fs.readFileSync(path.join(REPO, 'backend/src/modules/auth/auth.service.ts'), 'utf8') + execSync(`grep -rIh "bcrypt\\.\\(hash\\|genSalt\\)\\|argon2\\.hash\\|SALT_ROUNDS\\|BCRYPT" backend/src --include=*.ts | head -20`, { cwd: REPO, encoding: 'utf8' });
    const rounds = [...src.matchAll(/(?:SALT_ROUNDS|BCRYPT_ROUNDS|bcrypt\.hash\([^,]+,\s*)(\d{1,2})/g)].map((m) => Number(m[1]));
    expect(src).toMatch(/bcrypt|argon2/);
    if (rounds.length) expect(Math.min(...rounds), 'bcrypt cost').toBeGreaterThanOrEqual(10);
  });

  test('[SEC-AUT-008] logout revokes the server session; refresh cookie dead afterwards; cookies cleared @blocking @P1', async () => {
    note('S: 09 SEC-AUT-008', 'POST /auth/logout → 2xx + cookie cleared; refresh with the old cookie → 401', ['A: Back-button/UI part is covered by UAT-16 (manual) + AUTH-UI-*']);
    const { cookies, token } = await operatorLogin(true);
    const ck = refreshOf(cookies);
    if (!Object.keys(ck).length || !token) blocked('no refresh cookie/token from login');
    const api = await newApi();
    const out = await hit(api, 'POST', 'auth/logout', { token, headers: { Cookie: cookieHeader(cookies) }, data: {} });
    expect(out.status).toBeLessThan(300);
    const cleared = out.setCookie.join('\n');
    expect(cleared, 'logout must clear auth cookies (Max-Age=0/Expires in past)').toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/i);
    expect((await refreshWith(ck)).status, 'refresh after logout').toBe(401);
    const meAfter = await hit(await newApi(), 'GET', 'auth/me', { token });
    test.info().annotations.push({ type: 'observation', description: `access token after logout → ${meAfter.status} (stateless JWT may live until expiry)` });
  });

  test('[SEC-AUT-012] session fixation and concurrent sessions: login always issues a fresh refresh token; sessions are independent @blocking @P1', async () => {
    note('S: 09 SEC-AUT-012', 'login with a pre-set cookie does not reuse it; two logins → two valid families');
    const a = await operatorLogin(true);
    const b = await operatorLogin(true);
    const ra = refreshOf(a.cookies), rb = refreshOf(b.cookies);
    if (!Object.keys(ra).length) blocked('no refresh cookies');
    expect(Object.values(ra)[0]).not.toBe(Object.values(rb)[0]);
    // fixation: attacker plants a known refresh cookie, victim logs in → new value
    const api = await newApi();
    const c = await loginRaw(api, a.creds.email, a.creds.password, { rememberMe: true }, { Cookie: cookieHeader(ra) });
    expect(Object.values(refreshOf(cookiePairs(c)))[0], 'login must not echo/reuse a presented refresh cookie').not.toBe(Object.values(ra)[0]);
    expect((await refreshWith(rb)).status, 'second concurrent session still valid').toBe(200);
  });

  test('[SEC-AUT-012-devices] a device/session list endpoint exists for users @nonblocking @P3', async () => {
    note('S: 09 SEC-AUT-012 device list', 'GET /auth/sessions|devices answers 200');
    const t = await tokenFor('OPERATOR').catch(() => null);
    if (!creds('OPERATOR')) blocked('QA_OPERATOR_* not set');
    const api = await newApi();
    const codes = await Promise.all(['auth/sessions', 'auth/devices'].map((p) => hit(api, 'GET', p, { token: t! }).then((r) => r.status)));
    if (codes.every((c) => c === 404)) blocked('feature missing: no session/device list endpoint (auth/sessions, auth/devices → 404)');
    expect(codes.some((c) => c === 200)).toBeTruthy();
  });

  test('[SEC-AUT-013] suspended user: existing access token and refresh stop working, login refused @blocking @P0', async () => {
    note('S: 09 SEC-AUT-013', 'within 30 s of suspension: /auth/me → 401, login → 4xx', ['A: JwtStrategy re-reads user.status on every request (strategy L74-76)']);
    const { SUPERADMIN: sa } = await need('SUPERADMIN');
    const api = await newApi();
    const u = await createQaSystemUser(api, sa, 'viewer');
    if (!u.id) blocked(`could not create QA user (status ${u.status})`);
    try {
      const l = await loginRaw(api, u.email, u.password, { rememberMe: true });
      expect(l.status).toBe(200);
      const t = data(l).access_token as string;
      const ck = refreshOf(cookiePairs(l));
      expect((await hit(api, 'GET', 'auth/me', { token: t })).status).toBe(200);
      const s = await hit(api, 'POST', `users/${u.id}/suspend`, { token: sa, data: {} });
      expect(s.status, 'suspend call').toBeLessThan(300);
      let status = 0;
      for (let i = 0; i < 15; i++) { status = (await hit(await newApi(), 'GET', 'auth/me', { token: t })).status; if (status === 401) break; await sleep(2000); }
      expect(status, 'suspended user token must be rejected').toBe(401);
      expect([400, 401, 403]).toContain((await loginRaw(api, u.email, u.password)).status);
      if (Object.keys(ck).length) expect((await refreshWith(ck)).status).toBe(401);
    } finally { await removeQaUser(api, sa, u.id); }
  });

  test('[SEC-AUT-014] Google OAuth callback: forged/missing state or code never creates a session and never 5xx @blocking @P1', async () => {
    note('S: 09 SEC-AUT-014', '4xx (or documented 503 while the Google UI flag is off); no access_token in body');
    const api = await newApi();
    for (const p of ['auth/google/callback?code=forged&state=forged', 'auth/google/callback', 'client/auth/google/callback?code=x&state=y', 'client/auth/google/link-callback?code=x&state=y', 'client/sheets/google/callback?code=x&state=y']) {
      const r = await hit(api, 'GET', p, { retry429: false });
      const okNotConfigured = r.status === 503;
      expect(okNotConfigured || r.status < 500, `${p} → ${r.status}`).toBeTruthy();
      expect(r.text, p).not.toMatch(/access_token/);
      expect(r.setCookie.join(' '), `${p} set an auth cookie`).not.toMatch(/access_token|refresh/i);
    }
  });

  test('[SEC-AUT-014-redirect] Google login redirect: exact redirect_uri, state + nonce present, minimal scopes @nonblocking @P2', async () => {
    note('S: 09 SEC-AUT-014', 'Location has state, redirect_uri on our host, scope without full drive', ['A: Google OAuth client is in Testing mode (OBS-10)']);
    const api = await newApi();
    const st = await hit(api, 'GET', 'auth/google/status');
    const enabled = st.status === 200 && JSON.stringify(st.json).match(/"(enabled|available|configured)"\s*:\s*true/);
    if (!enabled) blocked('feature disabled: Google sign-in is off (auth/google/status not enabled)');
    const r = await hit(api, 'GET', 'auth/google/login', { retry429: false });
    const loc = r.headers['location'] ?? '';
    if (!loc) blocked('no redirect Location from /auth/google/login');
    const u = new URL(loc);
    expect(u.searchParams.get('state'), 'state missing').toBeTruthy();
    expect(u.searchParams.get('redirect_uri') ?? '', 'redirect_uri must be https (or loopback) on our own host').toMatch(/^https:\/\/[^/]*emdadsy\.com\/|^http:\/\/(127\.0\.0\.1|localhost)/);
    expect(u.searchParams.get('scope') ?? '', 'scope too broad').not.toMatch(/auth\/drive(?!\.file)\b|auth\/drive$/);
  });

  test('[SEC-AUT-015] client API keys: secret shown once & never listed, header auth only, regenerate/revoke immediate, scope enforced, failures locked @blocking @P0', async () => {
    note('S: 09 SEC-AUT-015; C: ApiKeyGuard/api-credentials.service', 'secret absent from list; key in URL → 401; old secret dead after regenerate; revoked → 403; wrong-scope → 403; lockout within 25 bad attempts', ['A: header names X-API-Key/X-API-Secret']);
    const { CLIENTADMIN: t } = await need('CLIENTADMIN');
    const api = await newApi();
    const created = await hit(api, 'POST', 'client/apis', { token: t, data: { name: qaTag('QA-key'), scope: 'oms' } });
    expect(created.status, 'create key').toBeLessThan(300);
    const k = data(created);
    const keyId = k.id as string, apiKey = k.apiKey as string, secret = k.apiSecret as string;
    expect(apiKey && secret, 'key+secret returned once').toBeTruthy();
    let current = secret;
    try {
      const list = await hit(api, 'GET', 'client/apis', { token: t });
      expect(list.text, 'plaintext secret must never be listed again').not.toContain(secret);
      expect(list.text).not.toMatch(/secretHash|"secret"\s*:/);
      const hdr = (s: string) => ({ 'X-API-Key': apiKey, 'X-API-Secret': s });
      expect((await hit(api, 'GET', 'v1/oms/orders?limit=1', { headers: hdr(current) })).status, 'valid key').toBe(200);
      expect([401, 403], 'key+secret in URL must not authenticate').toContain((await hit(api, 'GET', `v1/oms/orders?limit=1&apiKey=${apiKey}&apiSecret=${current}`)).status);
      expect((await hit(api, 'GET', 'v1/inbound/orders?limit=1', { headers: hdr(current) })).status, 'oms-scoped key must not reach inbound API').toBe(403);
      const regen = await hit(api, 'POST', `client/apis/${keyId}/regenerate`, { token: t, data: {} });
      expect(regen.status).toBeLessThan(300);
      const fresh = data(regen).apiSecret as string;
      expect((await hit(api, 'GET', 'v1/oms/orders?limit=1', { headers: hdr(current) })).status, 'old secret after regenerate').toBe(401);
      current = fresh;
      expect((await hit(api, 'GET', 'v1/oms/orders?limit=1', { headers: hdr(current) })).status).toBe(200);
      const rev = await hit(api, 'POST', `client/apis/${keyId}/revoke`, { token: t, data: {} });
      expect(rev.status).toBeLessThan(300);
      expect([401, 403], 'revoked key').toContain((await hit(api, 'GET', 'v1/oms/orders?limit=1', { headers: hdr(current) })).status);
      const codes: number[] = [];
      for (let i = 0; i < 24; i++) codes.push((await hit(api, 'GET', 'v1/oms/orders?limit=1', { headers: hdr(`wrong-${i}`), retry429: false })).status);
      expect(codes.some((c) => c === 429 || c === 423), `no lockout after 24 bad secrets: ${[...new Set(codes)]}`).toBeTruthy();
    } finally {
      await hit(api, 'POST', `client/apis/${keyId}/revoke`, { token: t, data: {} }).catch(() => undefined);
    }
  });
});

test.describe('SEC-OBS observations (verify first)', () => {
  test('[SEC-OBS-05] admin user detail for a CLIENT user id does not disclose name/email (V-038) @blocking @P2', async () => {
    note('S: 09 SEC-OBS-05 / V-038', 'body of /users/:clientUserId contains neither the email nor the full name');
    const { SUPERADMIN: sa, CLIENTADMIN: ca } = await need('SUPERADMIN', 'CLIENTADMIN');
    const api = await newApi();
    const me = await clientMe(api, ca);
    if (!me.id || !me.email) blocked('client me() did not return id/email');
    const r = await hit(api, 'GET', `users/${me.id}`, { token: sa });
    const name = String((me.raw as any)?.user?.fullName ?? (me.raw as any)?.fullName ?? '');
    expect(r.text.includes(me.email!), `email leaked (status ${r.status})`).toBeFalsy();
    if (name.length > 3) expect(r.text.includes(name), 'full name leaked').toBeFalsy();
  });

  test('[SEC-OBS-06] throttling is keyed on the real peer: spoofed X-Forwarded-For does not get a fresh bucket @nonblocking @P3', async () => {
    note('S: 09 SEC-OBS-06', 'x-ratelimit-remaining keeps decreasing although XFF changes', ['A: throttler emits x-ratelimit-* headers']);
    const api = await newApi();
    const remaining: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await hit(api, 'GET', 'auth/me', { headers: { 'X-Forwarded-For': `203.0.113.${10 + i}` }, retry429: false });
      const v = r.headers['x-ratelimit-remaining'];
      if (v !== undefined) remaining.push(Number(v));
    }
    if (remaining.length < 4) blocked('no x-ratelimit-remaining header exposed; cannot observe bucket');
    expect(remaining[remaining.length - 1], `remaining ${remaining} — a reset means XFF picks the bucket`).toBeLessThan(remaining[0]);
  });

  test('[SEC-OBS-07] every @Public route is on the reviewed allow-list and answers anonymous calls without 5xx @blocking @P1', async () => {
    note('S: 09 SEC-OBS-07 / SEC-PUB', 'public set ⊆ allow-list (auth, google, forms/submit, ops/health, webhooks, backup download token, documents/public)');
    const allow = /^\/(auth\/(login|refresh|logout|me|request-reset|reset-password|google\/)|client\/auth\/|forms\/submit|ops\/health|shipping\/webhooks|oms\/webhooks\/inbound|backups\/:id\/download|documents\/public|integrations\/google-drive\/callback|client\/sheets\/google\/callback)/;
    const pub = EPS.filter((e) => e.public);
    const unexpected = pub.filter((e) => !allow.test(e.path)).map((e) => `${e.method} ${e.path}`);
    expect(unexpected, 'public routes without a documented reason').toEqual([]);
    const api = await newApi();
    const bad: string[] = [];
    for (const e of pub.filter((x) => x.method === 'GET' && !/google\/(login|link)|download/.test(x.path))) {
      const r = await hit(api, 'GET', e.path.replace(/^\//, '').replace(/:\w+/g, ZERO_UUID), { retry429: false });
      if (r.status >= 500 && !(r.status === 503 && /google/.test(e.path))) bad.push(`${e.path} → ${r.status}`);
    }
    expect(bad).toEqual([]);
  });

  test('[SEC-OBS-09] no .env file is tracked or present in git history (counts only, values never read) @blocking @P1', async () => {
    note('S: 09 SEC-OBS-09 (owner decision on rotation pending)', 'git ls-files and git log --all find no .env* other than *.example');
    vpsOnly();
    const sh = (c: string) => execSync(c, { cwd: REPO, encoding: 'utf8', maxBuffer: 20_000_000 }).split('\n').filter(Boolean);
    const tracked = sh(`git ls-files | grep -E '(^|/)\\.env' || true`).filter((f) => !/\.example$|\.sample$|\.template$/.test(f) && !publicOnlyEnv(f));
    const history = sh(`git log --all --name-only --pretty=format: -- '*.env' '*.env.*' '.env*' | sort -u || true`).filter((f) => !/\.example$|\.sample$|\.template$/.test(f));
    expect(tracked, 'tracked env files').toEqual([]);
    expect(history.length, `env files ever committed (${history.length}) — rotate the secrets they held (owner decision X04)`).toBe(0);
  });

  test('[SEC-OBS-10] Google OAuth "Testing" mode is only a dependency: status endpoints answer and expose no client secret @nonblocking @P3', async () => {
    note('S: 09 SEC-OBS-10 (documents the dependency, not a vulnerability)', 'status endpoints < 500, body has no client_secret/refresh_token');
    const api = await newApi();
    for (const p of ['auth/google/status', 'client/auth/google/status']) {
      const r = await hit(api, 'GET', p);
      expect(r.status, p).toBeLessThan(500);
      expect(r.text, p).not.toMatch(/client_secret|refresh_token|GOCSPX/i);
    }
  });
});
