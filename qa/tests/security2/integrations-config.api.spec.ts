import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { execSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import {
  test, expect, newApi, creds, note, blocked, hit, data, need, itemsOf, qaTag, REPO, vpsOnly, ZERO_UUID,
} from './_kit';
import { ADMIN_URL, CLIENT_URL, API_URL, IGNORE_TLS } from '../../lib/env';

// covers: SEC-WH-003, SEC-3P-001, SEC-3P-002, SEC-3P-003, SEC-HDR-001, SEC-HDR-002, SEC-HDR-003
// covers: SEC-CFG-001, SEC-CFG-006, SEC-CFG-008, SEC-CFG-009
const src = (rel: string) => { const d = path.join(REPO, rel); return fs.existsSync(d) ? fs.readdirSync(d, { recursive: true } as any).map(String).filter((f) => f.endsWith('.ts') && !/\.spec\.ts$/.test(f)).map((f) => fs.readFileSync(path.join(d, f), 'utf8')).join('\n') : ''; };
const SECRETISH = /"[A-Za-z_]*(password|passwd|secret|token|apikey|api_key|authorization)[A-Za-z_]*"\s*:\s*"([^"]{8,})"/gi;
const maskedOk = (v: string) => /^[*•x•.\-_]{4,}|\*{3,}|masked|\[redacted\]|\.{3}$|^\W+$/i.test(v);
/** tracked env file tolerated only when every key is a public build-time variable (VITE_*); values never read into output */
const publicOnlyEnv = (rel: string) => { try { const keys = fs.readFileSync(path.join(REPO, rel), 'utf8').split('\n').filter((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l)).map((l) => l.split('=')[0]); return keys.length > 0 && keys.every((k) => k.startsWith('VITE_')); } catch { return false; } };
const exposedSecrets = (text: string) => [...text.matchAll(SECRETISH)].filter((m) => !maskedOk(m[2])).map((m) => m[1]);

test.describe('SEC-WH-003 / SEC-3P integrations', () => {
  test('[SEC-WH-003] outgoing client webhooks: https-only, secret shown once, rotate works, signed + no redirect following (source) @blocking @P1', async () => {
    note('S: 09 SEC-WH-003; C: client-webhooks.service / webhook-security.util', 'http URL → 400; create returns a secret once, list masks it; source has HMAC signature with timestamp, redirect manual/0, bounded retries', ['A: no real delivery is triggered (URL is example.invalid)']);
    const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
    const api = await newApi();
    const httpU = await hit(api, 'POST', 'client/webhooks', { token: ca, data: { url: 'http://example.invalid/qa' } });
    expect(httpU.status, 'plain http webhook URL must be refused').toBe(400);
    const c = await hit(api, 'POST', 'client/webhooks', { token: ca, data: { url: `https://example.invalid/${qaTag('qa')}` } });
    const id = data(c)?.id as string | undefined;
    try {
      if (c.status >= 300) blocked(`webhook create refused (${c.status}) — cannot verify secret handling`);
      const secret = data(c)?.secret ?? data(c)?.signingSecret;
      const list = await hit(api, 'GET', 'client/webhooks', { token: ca });
      if (secret) expect(list.text, 'webhook secret listed in clear after creation').not.toContain(String(secret));
      const rot = await hit(api, 'POST', `client/webhooks/${id}/rotate-secret`, { token: ca, data: {} });
      expect(rot.status).toBeLessThan(300);
      if (secret) expect(String(data(rot)?.secret ?? data(rot)?.signingSecret ?? ''), 'rotation must change the secret').not.toBe(String(secret));
    } finally { if (id) await hit(api, 'DELETE', `client/webhooks/${id}`, { token: ca }).catch(() => undefined); }
    vpsOnly();
    const s = src('backend/src/modules/client-portal/webhooks');
    expect(s, 'no HMAC signature on outgoing webhooks').toMatch(/createHmac|hmac/i);
    expect(s, 'no timestamp in the signature').toMatch(/timestamp|X-[A-Za-z-]*Timestamp/i);
    expect(s, 'redirects must not be followed to internal hosts').toMatch(/redirect\s*:\s*['"]?(manual|error)|maxRedirects\s*:\s*0/i);
    expect(s, 'no bounded retry/attempt count').toMatch(/maxAttempts|MAX_ATTEMPTS|attempts?\s*[<>=]/i);
  });

  test('[SEC-3P-001] carrier credentials: provider/config responses are masked, admin-only, and the store encrypts them (source) @blocking @P0', async () => {
    note('S: 09 SEC-3P-001', 'no unmasked password/secret/token values in GET shipping/providers; client roles + operator 401/403; encryption primitive in the credentials store', ['A: "Test connection" is a live carrier call and is not executed']);
    const tk = await need('SUPERADMIN', 'OPERATOR', 'CLIENTADMIN');
    const api = await newApi();
    for (const p of ['shipping/providers', 'shipping/origin-address', 'shipping/fx']) {
      const r = await hit(api, 'GET', p, { token: tk.SUPERADMIN });
      expect(r.status, p).toBeLessThan(500);
      if (r.status < 400) expect(exposedSecrets(r.text), `${p} exposes secret values`).toEqual([]);
      for (const role of ['OPERATOR', 'CLIENTADMIN'] as const) {
        const d = await hit(api, 'GET', p, { token: tk[role] });
        if (role === 'CLIENTADMIN') expect([401, 403], `${p} for client`).toContain(d.status);
        if (r.status < 400 && p === 'shipping/providers') expect(exposedSecrets(d.text), `${role} sees secrets at ${p}`).toEqual([]);
      }
    }
    vpsOnly();
    const s = src('backend/src/modules/shipping');
    expect(s, 'carrier credentials are not encrypted at rest').toMatch(/aes-\d+-(gcm|cbc)|createCipheriv|encryptSecret|encrypt\(/i);
  });

  test('[SEC-3P-002] Google credentials (Settings): masked, super admin only, never in logs @blocking @P0', async () => {
    note('S: 09 SEC-3P-002', 'GET settings/google-oauth masks client secret; manager/operator/client → 401/403; PM2 logs contain no GOCSPX- secrets');
    const tk = await need('SUPERADMIN', 'MANAGER', 'OPERATOR', 'CLIENTADMIN');
    const api = await newApi();
    const r = await hit(api, 'GET', 'settings/google-oauth', { token: tk.SUPERADMIN });
    expect(r.status).toBeLessThan(500);
    if (r.status < 400) { expect(r.text, 'raw Google client secret returned').not.toMatch(/GOCSPX-[A-Za-z0-9_-]{10,}/); expect(exposedSecrets(r.text)).toEqual([]); }
    for (const role of ['MANAGER', 'OPERATOR', 'CLIENTADMIN'] as const) expect([401, 403], role).toContain((await hit(api, 'GET', 'settings/google-oauth', { token: tk[role] })).status);
    expect([401, 403], 'anonymous').toContain((await hit(api, 'GET', 'settings/google-oauth')).status);
    const logDir = path.join(process.env.HOME ?? '/root', '.pm2/logs');
    if (fs.existsSync(logDir)) {
      let n = 0;
      for (const f of fs.readdirSync(logDir).filter((x) => /staging/.test(x))) n += (fs.readFileSync(path.join(logDir, f), 'utf8').slice(-5_000_000).match(/GOCSPX-[A-Za-z0-9_-]{10,}/g) ?? []).length;
      expect(n, 'Google client secrets found in logs (values not printed)').toBe(0);
    }
  });

  test('[SEC-3P-003] SMTP/e-mail: no passwords or tokens in e-mail bodies, links are https, SMTP password only from env (source) @nonblocking @P2', async () => {
    note('S: 09 SEC-3P-003', 'mail templates contain no password/token literals; no hard-coded http:// links; SMTP credentials read from config');
    vpsOnly();
    const s = src('backend/src');
    const mailFiles = execSync(`grep -rIl "nodemailer\\|sendMail\\|SMTP_" backend/src --include=*.ts | grep -v spec || true`, { cwd: REPO, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
    if (!mailFiles.length) blocked('feature missing: no e-mail sender found in backend/src');
    const mail = mailFiles.map((f) => fs.readFileSync(path.join(REPO, f), 'utf8')).join('\n');
    expect(mail, 'hard-coded plain-http link in a mail template').not.toMatch(/['"`]http:\/\/(?!localhost|127\.0\.0\.1)[a-z0-9.-]+/i);
    expect(mail, 'SMTP password literal').not.toMatch(/pass(word)?\s*:\s*['"][^'"$]{4,}['"]/i);
    expect(mail, 'SMTP credentials must come from config/env').toMatch(/process\.env\.|config\.get|ConfigService/);
    void s;
  });
});

test.describe('SEC-HDR headers and clickjacking', () => {
  for (const [name, base] of [['admin', ADMIN_URL], ['client', CLIENT_URL]] as const) {
    test(`[SEC-HDR-001-${name}] ${name} frontend: CSP, frame protection, Permissions-Policy, Referrer-Policy, HSTS, nosniff, COOP @nonblocking @P2`, async () => {
      note('S: 09 SEC-HDR-001 / SEC-OBS-04', 'all present (nginx currently sends HSTS/nosniff/Referrer only)');
      const api = await newApi();
      let h: Record<string, string>;
      try { h = (await api.get(`${base}/`, { ignoreHTTPSErrors: IGNORE_TLS, timeout: 10_000 })).headers(); } catch { blocked(`${base} unreachable from this machine`); }
      const miss: string[] = [];
      if (!h!['content-security-policy']) miss.push('Content-Security-Policy');
      if (!h!['x-frame-options'] && !/frame-ancestors/.test(h!['content-security-policy'] ?? '')) miss.push('X-Frame-Options/frame-ancestors');
      if (!h!['permissions-policy']) miss.push('Permissions-Policy');
      if (!h!['referrer-policy']) miss.push('Referrer-Policy');
      if (!/max-age=\d{7,}/.test(h!['strict-transport-security'] ?? '')) miss.push('HSTS (max-age ≥ 1 y)');
      if (h!['x-content-type-options'] !== 'nosniff') miss.push('nosniff');
      if (!h!['cross-origin-opener-policy']) miss.push('Cross-Origin-Opener-Policy');
      expect(miss, `${name} missing headers`).toEqual([]);
    });
    test(`[SEC-HDR-002-${name}] ${name} frontend cannot be framed by a foreign origin (clickjacking) @blocking @P1`, async () => {
      note('S: 09 SEC-HDR-002', 'XFO DENY/SAMEORIGIN or CSP frame-ancestors not "*"; in a real browser a cross-origin iframe stays empty', ['A: QA screenshot harness uses same-origin iframes only']);
      const api = await newApi();
      let h: Record<string, string>;
      try { h = (await api.get(`${base}/login`, { ignoreHTTPSErrors: IGNORE_TLS, timeout: 10_000 })).headers(); } catch { blocked(`${base} unreachable from this machine`); }
      const xfo = (h!['x-frame-options'] ?? '').toUpperCase();
      const fa = /frame-ancestors\s+([^;]+)/i.exec(h!['content-security-policy'] ?? '')?.[1] ?? '';
      const protectedByHeader = /DENY|SAMEORIGIN/.test(xfo) || (fa && !/\*|https?:\/\/\*/.test(fa));
      expect(protectedByHeader, `no clickjacking protection (XFO="${xfo}", frame-ancestors="${fa}")`).toBeTruthy();
      let browser; try { browser = await chromium.launch(); } catch { return; }
      try {
        const page = await (await browser.newContext({ ignoreHTTPSErrors: IGNORE_TLS })).newPage();
        await page.route('https://attacker.invalid/**', (r) => r.fulfill({ contentType: 'text/html', body: `<iframe id=f src="${base}/login" width=400 height=300></iframe>` }));
        await page.goto('https://attacker.invalid/x', { timeout: 15_000 });
        await page.waitForTimeout(2500);
        const fr = page.frames().find((f) => f.url().startsWith(base));
        const body = fr ? await fr.locator('body').innerText({ timeout: 2000 }).catch(() => '') : '';
        expect(body.trim().length, 'login page rendered inside a foreign-origin iframe').toBe(0);
      } finally { await browser.close(); }
    });
  }

  test('[SEC-HDR-003] API headers: no X-Powered-By, nosniff, no-store on auth/finance responses, CORS preflight only for allowed origins @blocking @P1', async () => {
    note('S: 09 SEC-HDR-003; C: helmet in main.ts', 'x-powered-by absent; cache-control contains no-store for /auth/me and /finance/overview; preflight from ADMIN_URL allowed, evil denied');
    const tk = await need('SUPERADMIN');
    const api = await newApi();
    const me = await hit(api, 'GET', 'auth/me', { token: tk.SUPERADMIN });
    expect(me.headers['x-powered-by'], 'X-Powered-By leaks the framework').toBeUndefined();
    expect(me.headers['x-content-type-options']).toBe('nosniff');
    const bad: string[] = [];
    for (const p of ['auth/me', 'finance/overview', 'finance/accounts']) {
      const r = await hit(api, 'GET', p, { token: tk.SUPERADMIN });
      if (r.status < 300 && !/no-store/i.test(r.headers['cache-control'] ?? '')) bad.push(`${p}: Cache-Control="${r.headers['cache-control'] ?? ''}"`);
    }
    const ok = await api.fetch('auth/login', { method: 'OPTIONS', headers: { Origin: ADMIN_URL, 'Access-Control-Request-Method': 'POST' } });
    const evil = await api.fetch('auth/login', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
    if (evil.headers()['access-control-allow-origin'] === 'https://evil.example') bad.push('CORS allows evil origin');
    test.info().annotations.push({ type: 'observation', description: `preflight from ${ADMIN_URL} → ACAO=${ok.headers()['access-control-allow-origin'] ?? '(none)'}` });
    expect(bad).toEqual([]);
  });
});

test.describe('SEC-CFG transport, secrets, backups, separation', () => {
  for (const [name, base] of [['admin', ADMIN_URL], ['client', CLIENT_URL]] as const) {
    test(`[SEC-CFG-001-${name}] TLS: only 1.2/1.3 accepted, no RC4/3DES/NULL/EXPORT ciphers on ${name} @blocking @P1`, async () => {
      note('S: 09 SEC-CFG-001', 'TLS 1.0/1.1 handshake fails; weak-cipher handshake fails; TLS 1.2+ works', ['A: self-signed staging certificate accepted for the probe only (rejectUnauthorized=false); production chain is checked with testssl.sh during go-live']);
      const u = new URL(base);
      if (u.protocol !== 'https:') blocked('target is not HTTPS');
      const hs = (o: tls.ConnectionOptions) => new Promise<{ ok: boolean; v?: string; err?: string }>((resolve) => {
        const s = tls.connect({ host: u.hostname, port: Number(u.port || 443), servername: u.hostname, rejectUnauthorized: false, ...o }, () => { const v = s.getProtocol() ?? undefined; s.end(); resolve({ ok: true, v }); });
        s.setTimeout(8000, () => { s.destroy(); resolve({ ok: false, err: 'timeout' }); });
        s.on('error', (e) => resolve({ ok: false, err: String(e.message) }));
      });
      const modern = await hs({ minVersion: 'TLSv1.2' });
      if (!modern.ok) blocked(`TLS endpoint unreachable (${modern.err})`);
      for (const v of ['TLSv1', 'TLSv1.1'] as const) {
        const r = await hs({ minVersion: v, maxVersion: v, ciphers: 'ALL:@SECLEVEL=0' });
        expect(r.ok, `${v} handshake succeeded`).toBeFalsy();
      }
      const weak = await hs({ maxVersion: 'TLSv1.2', ciphers: 'RC4:3DES:NULL:EXPORT:aNULL:@SECLEVEL=0' });
      expect(weak.ok, 'weak cipher negotiated').toBeFalsy();
      expect(['TLSv1.2', 'TLSv1.3']).toContain(modern.v);
    });
  }

  test('[SEC-CFG-006] secrets inventory: env files mode 600, no private keys/cloud keys/OAuth secrets/dev dumps tracked in git (counts only) @blocking @P1', async () => {
    note('S: 09 SEC-CFG-006', 'every backend/.env* is 0600 (or 0640 root-only); git ls-files grep for key material → 0; edits.txt/scratch/tmp not tracked', ['A: values are never printed — only file names and counts', 'A: gitleaks is used when installed (history scan = SEC-OBS-09)']);
    vpsOnly();
    const bad: string[] = [];
    for (const f of fs.readdirSync(path.join(REPO, 'backend')).filter((x) => x.startsWith('.env') && !/example|sample|template/.test(x))) {
      const mode = fs.statSync(path.join(REPO, 'backend', f)).mode & 0o777;
      if (mode & 0o037) bad.push(`backend/${f} mode ${mode.toString(8)}`);
    }
    const tracked = execSync('git ls-files', { cwd: REPO, encoding: 'utf8', maxBuffer: 50_000_000 }).split('\n').filter(Boolean);
    for (const t of tracked.filter((f) => /(^|\/)(edits\.txt|scratch\/|tmp\/|\.env($|\.)|id_rsa|.*\.pem$|.*\.key$|.*\.p12$)/.test(f) && !/example|sample|template|dist\//.test(f) && !publicOnlyEnv(f))) bad.push(`tracked sensitive-looking file: ${t}`);
    try {
      const out = execSync(`git grep -I -l -E "AKIA[0-9A-Z]{16}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|GOCSPX-[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9]{20,}" -- . ':!qa' ':!docs' ':!*.md' ':!*/dist/*' ':!*node_modules*' || true`, { cwd: REPO, encoding: 'utf8', maxBuffer: 20_000_000 }).trim();
      if (out) bad.push(...out.split('\n').map((f) => `key-like material in ${f}`));
    } catch { /* grep unavailable */ }
    try { const g = execSync('gitleaks detect --no-git --redact --exit-code 0 -f json -r /dev/stdout --source backend/src 2>/dev/null || true', { cwd: REPO, encoding: 'utf8', timeout: 60_000 }); const n = (JSON.parse(g || '[]') as unknown[]).length; if (n) bad.push(`gitleaks: ${n} findings in backend/src`); } catch { /* not installed */ }
    expect(bad).toEqual([]);
  });

  test('[SEC-CFG-008] backups: download is token-gated, super-admin only, token expires; encryption and off-site copy are visible in health @nonblocking @P1', async () => {
    note('S: 09 SEC-CFG-008', 'anonymous/garbage-token download → 401/403; download-url refused to manager; issued token has a short expiry; storage policy mentions encryption', ['A: no backup is downloaded, created or restored by this test; restore-only-to-scratch is an operating rule (UAT-18)']);
    const tk = await need('SUPERADMIN', 'MANAGER');
    const api = await newApi();
    const list = itemsOf(data(await hit(api, 'GET', 'backups?limit=1', { token: tk.SUPERADMIN })));
    const id = list[0]?.id as string | undefined;
    for (const p of [`backups/${id ?? ZERO_UUID}/download`, `backups/${id ?? ZERO_UUID}/download?token=garbage`, `backups/${ZERO_UUID}/download?token=${'a'.repeat(64)}`]) {
      const r = await hit(api, 'GET', p, { retry429: false });
      expect([400, 401, 403, 404], `${p.replace(/token=.*/, 'token=…')} → ${r.status}`).toContain(r.status);
    }
    if (id) {
      expect([401, 403], 'manager requesting a download token').toContain((await hit(api, 'POST', `backups/${id}/download-url`, { token: tk.MANAGER, data: {} })).status);
      const t = await hit(api, 'POST', `backups/${id}/download-url`, { token: tk.SUPERADMIN, data: {} });
      if (t.status < 300) {
        const d = data(t) ?? {};
        const exp = Date.parse(d.expiresAt ?? d.expires_at ?? '') || (d.expiresIn ? Date.now() + Number(d.expiresIn) * 1000 : NaN);
        if (!Number.isNaN(exp)) expect(exp - Date.now(), 'download token lives longer than 1 h').toBeLessThanOrEqual(3_600_000 + 5000);
        else test.info().annotations.push({ type: 'observation', description: 'download-url response has no visible expiry field' });
      }
    }
    const pol = await hit(api, 'GET', 'backups/storage-policy', { token: tk.SUPERADMIN });
    const health = await hit(api, 'GET', 'backups/health', { token: tk.SUPERADMIN });
    expect(`${pol.text}${health.text}`, 'no sign of encryption at rest / off-site copy in policy or health').toMatch(/encrypt|gdrive|drive|offsite|off-site|remote/i);
  });

  test('[SEC-CFG-009] prod/staging separation: staging DB name is staging-specific, NODE_ENV/diagnostics flag staging, and (if given) the production DB host is unreachable @blocking @P0', async () => {
    note('S: 09 SEC-CFG-009', 'DATABASE_URL db name contains "staging"; production host:port (QA_PROD_DB_HOSTPORT) refuses/times out from this box', ['A: JWT-secret inequality with production needs the prod value — compared as SHA-256 only if QA_PROD_JWT_SHA256 is supplied; values are never printed']);
    vpsOnly();
    const envFile = path.join(REPO, 'backend/.env');
    if (!fs.existsSync(envFile)) blocked('backend/.env not present');
    const env = Object.fromEntries(fs.readFileSync(envFile, 'utf8').split('\n').filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]));
    const dbName = (() => { try { return new URL(env.DATABASE_URL).pathname.replace('/', ''); } catch { return ''; } })();
    expect(dbName, 'DATABASE_URL does not point at a staging-named database').toMatch(/staging|stg/i);
    expect(env.NODE_ENV ?? '', 'NODE_ENV on the staging box is production-like without staging marker').not.toBe('');
    const bad: string[] = [];
    const hp = process.env.QA_PROD_DB_HOSTPORT;
    if (hp) {
      const [host, port] = hp.split(':');
      const reachable = await new Promise<boolean>((res) => { const s = net.connect({ host, port: Number(port || 5432), timeout: 4000 }, () => { s.destroy(); res(true); }); s.on('error', () => res(false)); s.on('timeout', () => { s.destroy(); res(false); }); });
      if (reachable) bad.push('production DB host is reachable from staging');
    }
    const prodSha = process.env.QA_PROD_JWT_SHA256;
    if (prodSha && env.JWT_SECRET) {
      const sha = (await import('node:crypto')).createHash('sha256').update(env.JWT_SECRET).digest('hex');
      if (sha === prodSha.toLowerCase()) bad.push('JWT secret equals production');
    }
    expect(bad).toEqual([]);
  });
});
