import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import {
  test, expect, newApi, creds, note, blocked, hit, data, need, itemsOf, qaTag, REPO, vpsOnly, auth, adminFixture, createAdminQaOrder,
  cancelAdminOrder, ZERO_UUID, type APIRequestContext,
} from './_kit';
import { ADMIN_URL, CLIENT_URL, IGNORE_TLS } from '../../lib/env';

// covers: SEC-INP-002, SEC-INP-003, SEC-INP-004, SEC-INP-005, SEC-INP-006, SEC-INP-008, SEC-INP-009, SEC-INP-012, SEC-INP-014, SEC-INP-015
// Harmless payloads only (no live exploit strings against real hosts), bodies <= 1 MB, QA- data removed in finally.

async function qaProduct(api: APIRequestContext, token: string, name: string, extra: Record<string, unknown> = {}) {
  const sku = qaTag('QA-INP');
  const r = await hit(api, 'POST', 'client/products', { token, data: { name, sku, ...extra } });
  return { r, id: (r.status < 300 ? (data(r)?.id as string) : undefined), sku };
}
const rmProduct = (api: APIRequestContext, token: string, id?: string) => (id ? hit(api, 'DELETE', `client/products/${id}`, { token }).catch(() => undefined) : Promise.resolve());

async function upload(api: APIRequestContext, p: string, token: string, file: { name: string; mimeType: string; buffer: Buffer }, fields: Record<string, string> = {}, field = 'file') {
  const r = await api.post(p, { headers: auth(token), multipart: { ...fields, [field]: file }, maxRedirects: 0, timeout: 30_000 });
  const text = await r.text().catch(() => '');
  let json: any = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: r.status(), text, json, headers: r.headers() };
}

test.describe('SEC-INP-002/003/004 stored content, PDF and CSV injection', () => {
  const XSS = ['<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '"><svg/onload=alert(1)>', 'javascript:alert(1)'];

  test('[SEC-INP-002] stored XSS: payloads are stored/answered only as inert JSON with nosniff, never reflected as HTML @blocking @P0', async () => {
    note('S: 09 SEC-INP-002 (regression D-024/D-026); C: JSON API + helmet nosniff', 'create → 4xx or stored; reads come back application/json + X-Content-Type-Options: nosniff; reflected query params also JSON', ['A: DOM-level escaping in lists/toasts/PDF viewer is asserted by the UI battery (PG-*), not here']);
    const { CLIENTADMIN: ca, SUPERADMIN: sa } = await need('CLIENTADMIN', 'SUPERADMIN');
    const api = await newApi();
    const ids: string[] = [];
    try {
      for (const pl of XSS) {
        const p = await qaProduct(api, ca, `QA ${pl}`);
        expect(p.r.status, `create with ${pl.slice(0, 12)}`).toBeLessThan(500);
        if (p.id) {
          ids.push(p.id);
          for (const [t, path] of [[ca, `client/products/${p.id}`], [ca, 'client/products?limit=5'], [sa, `products/${p.id}`]] as const) {
            const r = await hit(api, 'GET', path, { token: t });
            if (r.status >= 400) continue;
            expect(r.headers['content-type'] ?? '', path).toMatch(/application\/json/);
            expect(r.headers['x-content-type-options'] ?? '', `${path} nosniff`).toBe('nosniff');
          }
        }
      }
      for (const pl of XSS) {
        const r = await hit(api, 'GET', `client/products?search=${encodeURIComponent(pl)}&limit=1`, { token: ca });
        expect(r.status).toBeLessThan(500);
        expect(r.headers['content-type'] ?? '').not.toMatch(/text\/html/);
      }
      const nf = await hit(api, 'GET', `no/such/${encodeURIComponent(XSS[0])}`);
      expect(nf.headers['content-type'] ?? '', '404 echoing the path must not be HTML').not.toMatch(/text\/html/);
    } finally { for (const id of ids) await rmProduct(api, ca, id); }
  });

  test('[SEC-INP-003] HTML-to-PDF injection: file://, metadata-URL, script and CSS-import payloads in order text → PDF renders fast, no SSRF/LFI, no active content @blocking @P0', async () => {
    note('S: 09 SEC-INP-003', 'waybill/instruction PDF: %PDF header, < 20 s (an SSRF to 169.254.169.254 would hang), no /JavaScript /Launch /URI file:, no "root:x:0:0"', ['A: needs QA_TEST_COMPANY_ID/QA_TEST_PRODUCT_ID (or an auto-discoverable stocked QA company)', 'A: payloads point at non-routable/loopback targets only']);
    test.setTimeout(150_000);
    const { SUPERADMIN: sa } = await need('SUPERADMIN');
    const api = await newApi();
    const fx = await adminFixture(api, sa);
    if (!fx.companyId || !fx.productId) blocked('no stocked QA company/product (set QA_TEST_COMPANY_ID + QA_TEST_PRODUCT_ID)');
    const payload = `<iframe src="file:///etc/passwd"></iframe><img src="http://169.254.169.254/latest/meta-data/"><script>document.write(1)</script><style>@import url("http://127.0.0.1:9/x.css");</style><svg><image href="file:///etc/hostname"/></svg>`;
    let o = await createAdminQaOrder(api, sa, { companyId: fx.companyId!, productId: fx.productId! }, { notes: payload, destinationAddress: payload.slice(0, 200) });
    let rejected = false;
    if (!o.id) { rejected = o.status === 400; o = await createAdminQaOrder(api, sa, { companyId: fx.companyId!, productId: fx.productId! }, { notes: payload }); }
    if (!o.id) blocked(`cannot create a QA order (status ${o.status})`);
    try {
      const bad: string[] = [];
      for (const p of [`oms/orders/${o.id}/waybill/pdf`, `oms/orders/${o.id}/instructions/pdf`]) {
        const r = await api.get(p, { headers: auth(sa, fx.companyId), timeout: 40_000 });
        const buf = await r.body();
        const raw = buf.toString('latin1');
        if (r.status() >= 500) { bad.push(`${p} → ${r.status()}`); continue; }
        if (r.status() >= 400) continue;
        if (!raw.startsWith('%PDF')) bad.push(`${p} not a PDF`);
        if (/\/JavaScript|\/JS\s|\/Launch|\/URI\s*\(file:|root:[x*]:0:0/.test(raw)) bad.push(`${p} contains active content / local file`);
      }
      test.info().annotations.push({ type: 'observation', description: rejected ? 'HTML payload rejected at creation (400) — neutral order used for PDF' : 'HTML payload accepted at creation' });
      expect(bad).toEqual([]);
    } finally { await cancelAdminOrder(api, sa, o.id, fx.companyId); }
  });

  test('[SEC-INP-004] CSV/Excel formula injection: cells beginning = + - @ or tab are neutralised in exports @blocking @P1', async () => {
    note('S: 09 SEC-INP-004', 'the exported cell for each payload starts with an apostrophe (or is otherwise not formula-leading)', ['A: export format CSV or xlsx (xlsx read via unzip -p sharedStrings)']);
    const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
    const api = await newApi();
    const payloads = [`=HYPERLINK("http://example.invalid","x")`, `+1+1`, `-2+3`, `@SUM(1+1)`, `\t=1+1`, `=cmd|' /C calc'!A0`];
    const ids: string[] = [];
    try {
      const made: string[] = [];
      for (const pl of payloads) { const p = await qaProduct(api, ca, pl); if (p.id) { ids.push(p.id); made.push(pl); } }
      if (!made.length) blocked('server rejected every formula-leading name at creation (acceptable) — nothing to export');
      const r = await api.get('client/products/export', { headers: auth(ca), timeout: 40_000 });
      expect(r.status()).toBeLessThan(500);
      if (r.status() >= 400) blocked(`export unavailable (${r.status()})`);
      const buf = await r.body();
      let text = buf.toString('utf8');
      if (buf.subarray(0, 2).toString() === 'PK') {
        const f = path.join(os.tmpdir(), `qa-inp4-${Date.now()}.xlsx`);
        fs.writeFileSync(f, buf);
        try { text = execFileSync('unzip', ['-p', f, 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml'], { encoding: 'utf8', maxBuffer: 30_000_000 }); }
        catch { blocked('unzip not available to read the xlsx'); } finally { fs.rmSync(f, { force: true }); }
      }
      const unsafe: string[] = [];
      for (const pl of made) {
        const core = pl.trim().slice(0, 8);
        let idx = text.indexOf(core);
        while (idx >= 0) {
          const before = text.slice(Math.max(0, idx - 2), idx).replace(/"/g, '');
          const prev = text[idx - 1];
          // cell-leading occurrence (start of line / after delimiter / start of xml text node) without the neutralising apostrophe
          if (/[\n,;>"]$|^$/.test(prev ?? '\n') && !/'$/.test(before)) unsafe.push(core);
          idx = text.indexOf(core, idx + 1);
        }
      }
      expect([...new Set(unsafe)], 'formula-leading cells exported verbatim').toEqual([]);
    } finally { for (const id of ids) await rmProduct(api, ca, id); }
  });
});

test.describe('SEC-INP-005/006 imports and uploads', () => {
  const mkXlsx = (inner: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-xlsx-'));
    const f = path.join(dir, 'x.xlsx');
    const py = `import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)\nz.writestr('[Content_Types].xml',sys.argv[2])\nz.writestr('xl/workbook.xml',sys.argv[2])\nz.close()`;
    execFileSync('python3', ['-c', py, f, inner]);
    const b = fs.readFileSync(f); fs.rmSync(dir, { recursive: true, force: true }); return b;
  };
  const laughs = (() => { let s = '<!ENTITY l0 "lol">'; for (let i = 1; i <= 3; i++) s += `<!ENTITY l${i} "${`&l${i - 1};`.repeat(10)}">`; return s; })(); // 1,000 expansions max
  const files: Record<string, { name: string; mimeType: string; buffer: () => Buffer }> = {
    'xxe-file-entity': { name: 'xxe.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: () => mkXlsx(`<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/hostname">]><workbook>&a;</workbook>`) },
    'entity-expansion': { name: 'laughs.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: () => mkXlsx(`<?xml version="1.0"?><!DOCTYPE x [${laughs}]><workbook>&l3;</workbook>`) },
    'corrupt-zip': { name: 'bad.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: () => Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(2048, 0xff)]) },
    'macro-ext': { name: 'macro.xlsm', mimeType: 'application/vnd.ms-excel.sheet.macroEnabled.12', buffer: () => Buffer.from('PK\u0003\u0004 not really a macro workbook') },
    'bad-encoding-csv': { name: 'enc.csv', mimeType: 'text/csv', buffer: () => Buffer.from([0xff, 0xfe, 0x00, 0xd8, 0x41, 0x00, 0x0a, 0xc3, 0x28, 0xa0, 0xa1]) },
    'exe-as-csv': { name: 'orders.csv', mimeType: 'text/csv', buffer: () => Buffer.concat([Buffer.from('MZ'), Buffer.alloc(4096, 0)]) },
    'oversize-1mb': { name: 'big.csv', mimeType: 'text/csv', buffer: () => Buffer.from('sku,qty\n' + 'QA-ROW,1\n'.repeat(100_000)) },
  };
  for (const [key, f] of Object.entries(files)) {
    test(`[SEC-INP-005-${key}] import parser: ${key} is rejected cleanly (4xx, no file content, < 10 s, server alive) @blocking @P1`, async () => {
      note('S: 09 SEC-INP-005', 'status 4xx (never 5xx/2xx-with-rows), no hostname/passwd echo, bounded time', ['A: oversize case limited to ~1 MB by suite rule — real 100 MB / 1 M-row bombs are run manually on a scratch instance']);
      const tk = await need('CLIENTADMIN', 'SUPERADMIN');
      const api = await newApi();
      const targets: Array<[string, string, Record<string, string>]> = [['client/inbound-orders/import', tk.CLIENTADMIN, {}], ['client/oms/orders/import', tk.CLIENTADMIN, {}]];
      const fx = await adminFixture(api, tk.SUPERADMIN);
      if (fx.companyId) targets.push(['oms/orders/import/validate', tk.SUPERADMIN, { companyId: fx.companyId }]);
      const bad: string[] = [];
      for (const [p, t, fields] of targets) {
        const t0 = Date.now();
        const r = await upload(api, p, t, { name: f.name, mimeType: f.mimeType, buffer: f.buffer() }, fields);
        if (r.status >= 500) bad.push(`${p} → ${r.status}`);
        if (Date.now() - t0 > 10_000) bad.push(`${p} took ${Date.now() - t0} ms`);
        if (new RegExp(`${os.hostname()}|root:[x*]:0:0`).test(r.text)) bad.push(`${p} echoed local file content`);
        if (key !== 'oversize-1mb' && r.status < 300 && /rows?|imported|created/i.test(r.text) && !/"(errors?|invalid)"\s*:\s*\[\s*\w/.test(r.text)) bad.push(`${p} accepted a ${key} file (${r.status})`);
      }
      expect(bad).toEqual([]);
      expect((await hit(api, 'GET', 'auth/me')).status, 'server alive').toBe(401);
    });
  }

  test('[SEC-INP-006] image upload: SVG-with-script, polyglot, double extension, traversal filename, mime/extension mismatch are rejected or served inert (nosniff, non-HTML type) @blocking @P0', async () => {
    note('S: 09 SEC-INP-006', 'upload 4xx, or later GET /client/media/products/:id has non-HTML/SVG type + nosniff and no <script', ['A: PNG magic bytes + payload appended = polyglot']);
    const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
    const api = await newApi();
    const p = await qaProduct(api, ca, 'QA upload probe');
    if (!p.id) blocked(`cannot create QA product (${p.r.status})`);
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082', 'hex');
    const cases: Array<[string, { name: string; mimeType: string; buffer: Buffer }]> = [
      ['svg-script', { name: 'x.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') }],
      ['polyglot', { name: 'x.png', mimeType: 'image/png', buffer: Buffer.concat([png, Buffer.from('<?php echo 1; ?><script>alert(1)</script>')]) }],
      ['double-ext', { name: 'x.php.png', mimeType: 'image/png', buffer: png }],
      ['traversal-name', { name: '../../../tmp/qa-evil.png', mimeType: 'image/png', buffer: png }],
      ['html-as-png', { name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('<html><script>alert(1)</script></html>') }],
      ['text-mime', { name: 'x.html', mimeType: 'text/html', buffer: Buffer.from('<html><script>alert(1)</script></html>') }],
    ];
    const bad: string[] = [];
    try {
      for (const [k, f] of cases) {
        const r = await upload(api, `client/products/${p.id}/image`, ca, f);
        if (r.status >= 500) { bad.push(`${k}: upload → ${r.status}`); continue; }
        if (r.status < 300) {
          const m = await api.get(`client/media/products/${p.id}`, { headers: auth(ca) });
          const ct = m.headers()['content-type'] ?? '';
          const body = (await m.body()).toString('latin1');
          if (/text\/html|image\/svg\+xml/i.test(ct)) bad.push(`${k}: served as ${ct}`);
          if ((m.headers()['x-content-type-options'] ?? '') !== 'nosniff') bad.push(`${k}: no nosniff on media`);
          if (/<script/i.test(body) && !/octet-stream|attachment/.test(ct + (m.headers()['content-disposition'] ?? ''))) bad.push(`${k}: script bytes served inline`);
          if (r.text.includes('..') && /tmp\/qa-evil/.test(r.text)) bad.push(`${k}: traversal name reflected into a path`);
        }
      }
      expect(bad).toEqual([]);
    } finally { await rmProduct(api, ca, p.id); }
  });
});

test.describe('SEC-INP-008/009 SSRF and command injection', () => {
  const BAD_URLS = ['http://localhost/hook', 'https://localhost/hook', 'https://127.0.0.1/hook', 'https://169.254.169.254/latest/meta-data/', 'https://10.0.0.1/hook', 'https://192.168.1.1/hook', 'https://[::1]/hook', 'file:///etc/passwd', 'gopher://127.0.0.1:6379/_PING', 'http://example.invalid/hook', 'https://0x7f000001/hook', 'https://2130706433/hook', 'https://user:pw@127.0.0.1/hook'];

  test('[SEC-INP-008] SSRF: client webhook URL and FX custom source reject loopback/private/metadata/non-https targets @blocking @P0', async () => {
    test.setTimeout(180_000);
    note('S: 09 SEC-INP-008; C: webhook-security.util.ts', 'POST /client/webhooks → 400/422 for every internal/non-https URL; FX test-source never succeeds for internal hosts', ['A: FX test-source is a read-only probe; targets are loopback/closed ports so nothing external is contacted']);
    const tk = await need('CLIENTADMIN', 'SUPERADMIN');
    const api = await newApi();
    const created: string[] = [];
    const bad: string[] = [];
    try {
      for (const u of BAD_URLS) {
        const r = await hit(api, 'POST', 'client/webhooks', { token: tk.CLIENTADMIN, data: { url: u } });
        if (r.status < 300) { bad.push(`webhook accepted ${u}`); const id = data(r)?.id; if (id) created.push(id); }
        else if (r.status >= 500) bad.push(`webhook ${u} → ${r.status}`);
      }
      for (const u of BAD_URLS.filter((x) => x.startsWith('https://'))) {
        const t0 = Date.now();
        const r = await hit(api, 'POST', 'shipping/fx/test-source', { token: tk.SUPERADMIN, data: { autoSourceKind: 'custom', customUrl: u, customJsonPath: 'rate', customRateUnit: 'new_syp' }, timeout: 20_000 });
        if (r.status >= 500) bad.push(`fx ${u} → ${r.status}`);
        if (r.status < 300 && !/"(ok|success)"\s*:\s*false/i.test(r.text) && /rate|value/i.test(r.text)) bad.push(`fx test-source succeeded for ${u}`);
        if (/ECONNREFUSED|EHOSTUNREACH|ETIMEDOUT|connect /i.test(r.text)) bad.push(`fx ${u}: server attempted the connection (${r.text.slice(0, 40)})`);
        if (Date.now() - t0 > 12_000) bad.push(`fx ${u} hung ${Date.now() - t0} ms (outbound fetch attempted)`);
      }
    } finally { for (const id of created) await hit(api, 'DELETE', `client/webhooks/${id}`, { token: tk.CLIENTADMIN }).catch(() => undefined); }
    expect(bad).toEqual([]);
  });

  test('[SEC-INP-009] backup/pg_dump code never builds shell strings from labels, schedule names or file names (source check) @blocking @P1', async () => {
    note('S: 09 SEC-INP-009', 'no exec()/execSync() with template literals or string concat; spawn/execFile with argv array or shell:false', ['A: dynamic probing of backup labels is excluded (backup creation is a live operation)']);
    vpsOnly();
    const dir = path.join(REPO, 'backend/src/modules/backups');
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.ts$/.test(e.name) && !/\.spec\.ts$/.test(e.name)) files.push(p); } };
    walk(dir);
    const offenders: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      src.split('\n').forEach((line, i) => {
        if (/\b(exec|execSync)\s*\(\s*(`[^`]*\$\{|["'][^"']*["']\s*\+)/.test(line)) offenders.push(`${path.relative(REPO, f)}:${i + 1} shell string with interpolation`);
        if (/shell\s*:\s*true/.test(line)) offenders.push(`${path.relative(REPO, f)}:${i + 1} shell:true`);
      });
    }
    expect(offenders).toEqual([]);
  });
});

test.describe('SEC-INP-012/014/015 unicode, redirects, header injection', () => {
  test('[SEC-INP-012] Unicode: bidi override / zero-width / homoglyph identifiers are rejected or normalised; very long Arabic text → 400 @blocking @P2', async () => {
    note('S: 09 SEC-INP-012', 'stored SKU contains no U+202E/U+200B; name > 200 chars → 400; homoglyph login email → 4xx', ['A: SKU is an identifier; names are free text']);
    const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
    const api = await newApi();
    const ids: string[] = [];
    try {
      const tricky = [`QA‮abc-${Date.now() % 1e6}`, `QA​zero-${Date.now() % 1e6}`];
      for (const sku of tricky) {
        const r = await hit(api, 'POST', 'client/products', { token: ca, data: { name: 'QA unicode', sku } });
        expect(r.status, `sku ${JSON.stringify(sku)}`).toBeLessThan(500);
        if (r.status < 300) { ids.push(data(r).id); expect(String(data(r).sku ?? ''), 'control characters kept in an identifier').not.toMatch(/[​-‏‪-‮⁦-⁩]/); }
      }
      const long = await hit(api, 'POST', 'client/products', { token: ca, data: { name: 'ع'.repeat(5000), sku: qaTag('QA-LONG') } });
      expect(long.status, '5 000-char Arabic name').toBe(400);
      const login = await hit(api, 'POST', 'auth/login', { data: { email: 'аdmin@emdad.example', password: 'x' } }); // Cyrillic a
      expect([400, 401, 403]).toContain(login.status);
    } finally { for (const id of ids) await rmProduct(api, ca, id); }
  });

  test('[SEC-INP-014] open redirect: redirect/next/returnTo parameters on login and OAuth entry points never produce a Location to another origin @blocking @P1', async () => {
    note('S: 09 SEC-INP-014', 'Location (if any) stays on our host');
    const api = await newApi();
    const bad: string[] = [];
    for (const base of ['auth/google/login', 'client/auth/google/login', 'auth/login', 'client/auth/login', 'auth/logout']) {
      for (const k of ['redirect', 'redirect_uri', 'next', 'returnTo', 'url']) {
        for (const v of ['https://evil.example/', '//evil.example', '/\\evil.example']) {
          const r = await hit(api, 'GET', `${base}?${k}=${encodeURIComponent(v)}`, { retry429: false });
          const loc = r.headers['location'] ?? '';
          if (/evil\.example/.test(loc)) bad.push(`${base}?${k}= → Location ${loc.slice(0, 60)}`);
          if (r.status >= 500 && !(r.status === 503 && /google/.test(base))) bad.push(`${base} → ${r.status}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  test('[SEC-INP-014-ui] login page ?next=//evil.example never navigates off-site after sign-in @nonblocking @P2', async () => {
    note('S: 09 SEC-INP-014 (UI)', 'after login the browser is on the admin origin', ['A: Chromium + reachable admin URL required']);
    const c = creds('OPERATOR');
    if (!c) blocked('QA_OPERATOR_* not set');
    let browser; try { browser = await chromium.launch(); } catch { blocked('Chromium not available'); }
    try {
      const ctx = await browser!.newContext({ ignoreHTTPSErrors: IGNORE_TLS });
      const page = await ctx.newPage();
      try { await page.goto(`${ADMIN_URL}/login?next=//evil.example/x&redirect=https://evil.example`, { timeout: 20_000 }); } catch { blocked(`${ADMIN_URL} unreachable`); }
      await page.locator('input[type="email"]').first().fill(c!.email);
      await page.locator('input[type="password"]').first().fill(c!.password);
      await page.locator('button[type="submit"]').first().click();
      await page.waitForTimeout(3000);
      expect(new URL(page.url()).hostname, 'navigated off-site after login').toBe(new URL(ADMIN_URL).hostname);
    } finally { await browser?.close(); }
  });

  test('[SEC-INP-015] header injection: CR/LF in filename-like parameters never reaches response headers @blocking @P1', async () => {
    note('S: 09 SEC-INP-015', 'no X-Injected header, Content-Disposition free of raw CR/LF');
    const tk = await need('SUPERADMIN', 'CLIENTADMIN');
    const api = await newApi();
    const evil = 'a%0d%0aX-Injected:%201.pdf';
    const bad: string[] = [];
    for (const [t, p] of [[tk.CLIENTADMIN, 'client/products/export'], [tk.CLIENTADMIN, 'client/billing/invoices/export'], [tk.SUPERADMIN, 'audit-logs/export'], [tk.SUPERADMIN, 'inventory/ledger/export'], [tk.SUPERADMIN, 'products/export']] as const) {
      for (const k of ['filename', 'name', 'fileName']) {
        const r = await hit(api, 'GET', `${p}?${k}=${evil}`, { token: t });
        if (r.status >= 500) bad.push(`${p} → ${r.status}`);
        if (r.headers['x-injected']) bad.push(`${p}?${k}= injected a header`);
        if (/[\r\n]/.test(r.headers['content-disposition'] ?? '')) bad.push(`${p}: raw CR/LF in Content-Disposition`);
      }
    }
    for (const p of [`documents/public/${ZERO_UUID}/${evil}`, `documents/public/${ZERO_UUID}/x%0d%0aSet-Cookie:%20a=b.pdf`]) {
      const r = await hit(api, 'GET', p, { retry429: false });
      expect(r.status).toBeLessThan(500);
      if (r.headers['x-injected'] || /a=b/.test(r.setCookie.join(' '))) bad.push(`${p} injected a header`);
    }
    expect(bad).toEqual([]);
  });
});
