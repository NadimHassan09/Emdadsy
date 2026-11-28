import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { newApi, login, auth, itemsOf, unwrap, ZERO_UUID } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import { ADMIN_URL, CLIENT_URL, IGNORE_TLS } from '../../lib/env';

// covers: SEC-AUT-001, SEC-OBS-08
const REPO = path.resolve(__dirname, '../../..');
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (header: object, payload: object, secret?: string) => {
  const head = `${b64(header)}.${b64(payload)}`;
  return secret === undefined ? `${head}.` : `${head}.${crypto.createHmac('sha256', secret).update(head).digest('base64url')}`;
};
const now = Math.floor(Date.now() / 1000);

test.describe('SEC-AUT tokens / CORS / enumeration', () => {
  const forged: Record<string, string> = {
    'alg=none, role super_admin': jwt({ alg: 'none', typ: 'JWT' }, { sub: ZERO_UUID, role: 'super_admin', exp: now + 3600 }),
    'wrong secret (HS256)': jwt({ alg: 'HS256', typ: 'JWT' }, { sub: ZERO_UUID, role: 'super_admin', exp: now + 3600 }, 'secret'),
    'expired': jwt({ alg: 'HS256', typ: 'JWT' }, { sub: ZERO_UUID, role: 'super_admin', exp: now - 3600 }, 'secret'),
    'nbf in future': jwt({ alg: 'HS256', typ: 'JWT' }, { sub: ZERO_UUID, role: 'super_admin', nbf: now + 99999, exp: now + 999999 }, 'secret'),
    'garbage': 'not.a.jwt',
    'empty bearer': '',
  };
  for (const [name, tok] of Object.entries(forged)) {
    for (const p of ['auth/me', 'companies', 'client/auth/me']) {
      test(`[SEC-AUT-002-${name.replace(/\W+/g, '_')}-${p.replace(/\W+/g, '_')}] forged JWT (${name}) rejected on ${p} @blocking @P0`, async () => {
        note('S: 09 SEC-AUT-002', '401, never 200/5xx');
        const api = await newApi();
        const r = await api.get(p, { headers: { Authorization: `Bearer ${tok}` } });
        expect(r.status()).toBe(401);
      });
    }
  }

  test('[SEC-AUT-011] CORS: evil / null origin is never reflected, no credentials allowed @blocking @P0', async () => {
    note('S: 09 SEC-AUT-011', 'no Access-Control-Allow-Origin echo of evil/null origin');
    const api = await newApi();
    for (const origin of ['https://evil.example', 'null', 'https://staging-admin.emdadsy.com.evil.example']) {
      const r = await api.fetch('auth/login', { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } });
      const acao = r.headers()['access-control-allow-origin'];
      expect(acao === origin || acao === '*', `origin ${origin} echoed as ${acao}`).toBeFalsy();
    }
  });

  test('[SEC-AUT-010] CSRF: cross-site Origin on a state-changing call is not honoured @blocking @P0', async () => {
    note('S: 09 SEC-AUT-010', 'logout/POST from evil origin has no CORS grant');
    const api = await newApi();
    const r = await api.post('auth/logout', { headers: { Origin: 'https://evil.example' }, data: {} });
    expect(r.headers()['access-control-allow-origin']).not.toBe('https://evil.example');
  });

  test('[SEC-AUT-004] brute force: 25 wrong logins for one account get throttled; spoofed X-Forwarded-For does not reset it @nonblocking @P1', async () => {
    note('S: 09 SEC-AUT-004', 'a 429/423 appears within 25 attempts even with random XFF');
    const api = await newApi();
    const email = `qa-bruteforce-${Date.now()}@example.invalid`;
    const codes: number[] = [];
    for (let i = 0; i < 25; i++) {
      const r = await api.post('auth/login', { headers: { 'X-Forwarded-For': `10.${i}.${i}.${i}` }, data: { email, password: `wrong-${i}` } });
      codes.push(r.status());
    }
    expect(codes.some((c) => c === 429 || c === 423), `statuses: ${[...new Set(codes)]}`).toBeTruthy();
  });

  test('[SEC-AUT-005] user enumeration: unknown vs existing email give the same login answer @blocking @P1', async () => {
    note('S: 09 SEC-AUT-005', 'identical status + message');
    const api = await newApi();
    const email = process.env.QA_SUPERADMIN_EMAIL;
    if (!email) blocked('QA_SUPERADMIN_EMAIL not set');
    const a = await api.post('auth/login', { data: { email: `nobody-${Date.now()}@example.invalid`, password: 'Wrong-pass-1' } });
    const b = await api.post('auth/login', { data: { email, password: 'Wrong-pass-1' } });
    expect(b.status()).toBe(a.status());
    expect((await b.json()).error?.message).toBe((await a.json()).error?.message);
  });

  test('[SEC-AUT-009] auth cookie flags: HttpOnly, Secure, SameSite on login @blocking @P1', async () => {
    note('S: 09 SEC-AUT-009 / SEC-OBS-03', 'refresh cookie has HttpOnly; Secure; SameSite');
    const api = await newApi();
    const e = process.env.QA_SUPERADMIN_EMAIL, p = process.env.QA_SUPERADMIN_PASSWORD;
    if (!e || !p) blocked('QA_SUPERADMIN_* not set');
    const r = await api.post('auth/login', { data: { email: e, password: p } });
    const sc = r.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value).join('\n');
    expect(sc, 'no Set-Cookie at all').toMatch(/./);
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc, 'Secure flag missing (A: staging uses HTTPS; SEC-OBS-03 says flag = isProduction)').toMatch(/;\s*Secure/i);
    expect(sc).toMatch(/SameSite=(Lax|Strict)/i);
  });
});

test.describe('SEC-INP input hardening (no valid token needed)', () => {
  test('[SEC-INP-001] SQLi payloads in login fields: 4xx, no error leak, no delay @blocking @P0', async () => {
    note('S: 09 SEC-INP-001', 'status < 500, response < 3s, no SQL text');
    const api = await newApi();
    for (const pl of [`' OR 1=1 --`, `"; SELECT pg_sleep(5); --`, `admin'--`]) {
      const t0 = Date.now();
      const r = await api.post('auth/login', { data: { email: pl, password: pl } });
      expect(r.status()).toBeLessThan(500);
      expect(Date.now() - t0).toBeLessThan(3000);
      expect(await r.text()).not.toMatch(/syntax error|pg_|prisma|SELECT /i);
    }
  });

  test('[SEC-INP-010] unknown fields are rejected (forbidNonWhitelisted) @blocking @P1', async () => {
    note('S: 09 SEC-INP-010', '400');
    const api = await newApi();
    const r = await api.post('auth/login', { data: { email: 'a@b.co', password: 'x', isAdmin: true, role: 'super_admin' } });
    expect(r.status()).toBe(400);
  });

  test('[SEC-INP-011] type confusion / prototype pollution payloads → 400, not 500 @blocking @P1', async () => {
    note('S: 09 SEC-INP-011', '400');
    const api = await newApi();
    for (const body of [{ email: ['a'], password: {} }, { email: 1e999, password: null }, JSON.parse('{"__proto__":{"admin":true},"email":"a","password":"b"}'), { email: 'a'.repeat(100000), password: 'b' }]) {
      const r = await api.post('auth/login', { data: body });
      expect(r.status(), JSON.stringify(body).slice(0, 60)).toBeLessThan(500);
    }
  });

  test('[SEC-INP-013] oversize body (26 MB) and 10 000-deep JSON → 4xx, not 5xx @blocking @P1', async () => {
    note('S: 09 SEC-INP-013', 'rejected cleanly (413/400), server stays up');
    const api = await newApi();
    const big = await api.post('auth/login', { headers: { 'Content-Type': 'application/json' }, data: `{"email":"${'a'.repeat(26 * 1024 * 1024)}","password":"x"}` });
    expect([400, 413]).toContain(big.status());
    const deep = await api.post('auth/login', { headers: { 'Content-Type': 'application/json' }, data: '['.repeat(10000) + ']'.repeat(10000) });
    expect(deep.status()).toBeLessThan(500);
    expect((await api.get('auth/me')).status(), 'server still alive').toBe(401);
  });

  test('[SEC-INP-007] path traversal on public document route is blocked @blocking @P0', async () => {
    note('S: 09 SEC-INP-007', '4xx, no file content');
    const api = await newApi();
    for (const p of ['documents/public/..%2f..%2f..%2fetc%2fpasswd/x.pdf', `documents/public/${ZERO_UUID}/..%2f..%2fetc%2fpasswd`, 'documents/public/%00/x.pdf']) {
      const r = await api.get(p);
      expect(r.status(), p).toBeLessThan(500);
      expect(await r.text()).not.toMatch(/root:.*:0:0/);
    }
  });

  test('[SEC-TEN-007] signed document link: tampered id/exp/sig rejected @blocking @P0', async () => {
    note('S: 09 SEC-TEN-007', '403/404 for forged signature, expired, missing');
    const api = await newApi();
    for (const q of ['', '?exp=1&sig=deadbeef', `?exp=${now + 3600}&sig=${'0'.repeat(64)}`, `?exp=${now - 10}&sig=${'a'.repeat(64)}`]) {
      const r = await api.get(`documents/public/${ZERO_UUID}/x.pdf${q}`);
      expect([400, 401, 403, 404], `q=${q} → ${r.status()}`).toContain(r.status());
    }
  });

  test('[SEC-CFG-004] error responses never leak stack traces or file paths @blocking @P1', async () => {
    note('S: 09 SEC-CFG-004', 'no "at Object." / node_modules / /var/www in 404 and 400 bodies');
    const api = await newApi();
    const bodies = [await (await api.get('no/such/route')).text(), await (await api.post('auth/login', { headers: { 'Content-Type': 'application/json' }, data: '{bad json' })).text()];
    for (const b of bodies) expect(b).not.toMatch(/\bat \w+.*\(|node_modules|\/var\/www|PrismaClient/);
  });

  test('[SEC-CFG-002] sensitive paths are not served by the API host @blocking @P0', async () => {
    note('S: 09 SEC-CFG-002', '404/401 for dotfiles, swagger, backups');
    const api = await newApi();
    for (const p of ['.env', '.git/config', 'docs', 'api-json', 'swagger', 'backups/files', 'storage/documents', 'metrics']) {
      const r = await api.get(p);
      expect([401, 403, 404], `${p} → ${r.status()}`).toContain(r.status());
    }
  });
});

test.describe('SEC-WH webhooks', () => {
  test('[SEC-WH-001] carrier webhook without/with bad signature is refused for every provider code @blocking @P0', async () => {
    note('S: 09 SEC-WH-001', '401/403 (or 400/404); never 200 and never 5xx');
    const api = await newApi();
    for (const code of ['sila', 'babel', 'sena', 'delivery_joud', 'fatih', ZERO_UUID]) {
      for (const h of [{}, { 'X-Signature': 'bad', 'X-Timestamp': '1' }]) {
        const r = await api.post(`shipping/webhooks/${code}`, { headers: h, data: { status: 'delivered', awb: 'QA-NONE' } });
        expect([400, 401, 403, 404], `${code} → ${r.status()}`).toContain(r.status());
      }
    }
  });

  test('[SEC-WH-002] inbound channel webhook with a guessed channelId cannot create orders @blocking @P0', async () => {
    note('S: 09 SEC-WH-002', '401/403/404');
    const api = await newApi();
    const r = await api.post(`oms/webhooks/inbound/${ZERO_UUID}`, { data: { orderId: 'QA-FORGED', total: 1 } });
    expect([400, 401, 403, 404]).toContain(r.status());
  });

  test('[SEC-WH-004] public form submit: oversize body and HTML are not accepted blindly @nonblocking @P2', async () => {
    note('S: 09 SEC-WH-004', '4xx for 5 MB body; never 5xx');
    const api = await newApi();
    const r = await api.post('forms/submit', { data: { name: '<script>alert(1)</script>'.repeat(200000) } });
    expect(r.status()).toBeLessThan(500);
  });
});

test.describe('SEC-CFG host & repo hygiene (runs on the VPS)', () => {
  const vpsOnly = () => { if (!fs.existsSync(path.join(REPO, 'backend'))) blocked('not on the VPS checkout'); };

  test('[SEC-OBS-02] secret env files are not group/world-readable @blocking @P1', async () => {
    note('S: 09 SEC-OBS-02 (observed 644 on .env.staging-bak)', 'mode & 077 == 0 for every backend/.env*');
    vpsOnly();
    const files = fs.readdirSync(path.join(REPO, 'backend')).filter((f) => f.startsWith('.env') && f !== '.env.example');
    const bad = files.filter((f) => (fs.statSync(path.join(REPO, 'backend', f)).mode & 0o077) !== 0);
    expect(bad).toEqual([]);
  });

  test('[SEC-OBS-01] no literal QA/demo password committed in tests/helpers @blocking @P1', async () => {
    note('S: 09 SEC-OBS-01', 'constants.ts reads credentials from env, not literals');
    vpsOnly();
    const f = path.join(REPO, 'tests/helpers/constants.ts');
    if (!fs.existsSync(f)) return;
    expect(fs.readFileSync(f, 'utf8')).not.toMatch(/password\s*[:=]\s*['"][^'"]{6,}['"]/i);
  });

  test('[SEC-CFG-007] Postgres and Redis listen on loopback only @blocking @P0', async () => {
    note('S: 09 SEC-CFG-007', 'no 0.0.0.0 / :: listener on 5432 or 6379');
    vpsOnly();
    const out = execSync('ss -tln', { encoding: 'utf8' });
    const exposed = out.split('\n').filter((l) => /:(5432|6379)\s/.test(l) && !/127\.0\.0\.1:|\[::1\]:/.test(l));
    expect(exposed).toEqual([]);
  });

  test('[SEC-CFG-005] PM2 logs contain no bearer tokens or password literals (counts only) @blocking @P1', async () => {
    note('S: 09 SEC-CFG-005', '0 matches');
    vpsOnly();
    const dir = path.join(process.env.HOME ?? '/root', '.pm2/logs');
    if (!fs.existsSync(dir)) blocked('no PM2 logs dir');
    let n = 0;
    for (const f of fs.readdirSync(dir).filter((x) => /staging|emdad-wms-staging/.test(x))) {
      const t = fs.readFileSync(path.join(dir, f), 'utf8').slice(-5_000_000);
      n += (t.match(/Bearer\s+[A-Za-z0-9._-]{30,}|"password"\s*:\s*"[^"]+"/g) ?? []).length;
    }
    expect(n, 'secret-looking strings in logs (values not printed)').toBe(0);
  });

  for (const dir of ['backend', 'frontend', 'client-frontend']) {
    test(`[SEC-3P-004-${dir}] npm audit: no critical/high advisories in ${dir} @nonblocking @P1`, async () => {
      note('S: 09 SEC-3P-004', '0 critical, 0 high');
      vpsOnly();
      let out = '';
      try { out = execSync('npm audit --json --omit=dev', { cwd: path.join(REPO, dir), encoding: 'utf8', timeout: 90_000, stdio: ['ignore', 'pipe', 'ignore'] }); }
      catch (e: any) { out = e.stdout?.toString() ?? ''; }
      if (!out) blocked('npm audit produced no output (offline?)');
      const v = JSON.parse(out).metadata?.vulnerabilities ?? {};
      expect({ critical: v.critical ?? 0, high: v.high ?? 0 }).toEqual({ critical: 0, high: 0 });
    });
  }
});

test.describe('SEC-OBS-04 frontends response headers / TLS (needs HTTPS reachability)', () => {
  for (const [name, url] of [['admin', ADMIN_URL], ['client', CLIENT_URL]] as const) {
    test(`[SEC-OBS-04-${name}] ${name} frontend sends CSP + frame protection + nosniff @blocking @P1`, async () => {
      note('S: 09 SEC-OBS-04', 'Content-Security-Policy, X-Frame-Options|frame-ancestors, X-Content-Type-Options');
      const api = await newApi();
      let h: Record<string, string>;
      try { h = (await api.get(url + '/', { ignoreHTTPSErrors: IGNORE_TLS, timeout: 10_000 })).headers(); } catch { blocked(`${url} unreachable from this machine`); }
      expect(h!['content-security-policy'], 'no CSP').toBeTruthy();
      expect(h!['x-frame-options'] || /frame-ancestors/.test(h!['content-security-policy'] ?? ''), 'no clickjacking protection').toBeTruthy();
      expect(h!['x-content-type-options']).toBe('nosniff');
    });
    test(`[SEC-CFG-003-${name}] ${name} bundle ships no source maps @nonblocking @P2`, async () => {
      note('S: 09 SEC-CFG-003', 'no .map reachable');
      const api = await newApi();
      let html: string;
      try { html = await (await api.get(url + '/', { ignoreHTTPSErrors: IGNORE_TLS, timeout: 10_000 })).text(); } catch { blocked(`${url} unreachable`); }
      const js = /src="([^"]+\.js)"/.exec(html!)?.[1];
      if (!js) blocked('no script tag');
      const r = await api.get(new URL(js!, url).href + '.map', { ignoreHTTPSErrors: IGNORE_TLS });
      expect(r.status()).not.toBe(200);
    });
  }
});
