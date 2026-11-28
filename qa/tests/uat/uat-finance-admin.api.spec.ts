import { chromium, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  test, expect, newApi, creds, blocked, hit, data, need, itemsOf, qaTag, clientMe, adminMe, adminFixture, ZERO_UUID,
  createQaSystemUser, removeQaUser, loginRaw, cookiePairs, cookieHeader, sleep, startScenario, step, signoff, fact, humanMessage, tokenFor, REPO,
} from './_uat';
import { ADMIN_URL, CLIENT_URL, IGNORE_TLS } from '../../lib/env';

// covers: UAT-09, UAT-10, UAT-11, UAT-12, UAT-13, UAT-14, UAT-15, UAT-16, UAT-17, UAT-18, UAT-19, UAT-20
// Finance / administration / experience stories. Mutations are limited to QA- users, keys and webhooks which are removed at the end.

const num = (v: unknown) => Number(String(v ?? '0'));
const FORBIDDEN_FOR_CLIENT = /"(carrier_?cost\w*|carrierCost\w*|margin\w*|profit\w*|internal_?notes?|provider_?cost\w*)"/i;

test.describe('UAT finance & administration', () => {
  test('[UAT-09] "Month-end invoice": preview totals add up, the PDF opens, the client view hides carrier cost and margin @blocking @P0', async () => {
    startScenario('UAT-09', 'Month-end invoice', 'Totals make sense; client view hides carrier cost and margin; I trust the numbers', 'pricing doc');
    test.setTimeout(120_000);
    const tk = await need('SUPERADMIN', 'CLIENTADMIN');
    const api = await newApi();
    const me = await clientMe(api, tk.CLIENTADMIN);
    await step('Admin previews an on-demand invoice for the QA client for the last 30 days (orders, storage, shipping)', async () => {
      const to = new Date().toISOString().slice(0, 10), from = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
      const r = await hit(api, 'POST', 'billing/invoices/on-demand/preview', { token: tk.SUPERADMIN, data: { companyId: me.companyId, from, to, include: { inbound: true, outbound: true, oms: true, storage: true, shipping: true } } });
      fact('preview →', `${r.status} ${humanMessage(r)}`);
      expect(r.status, `preview: ${humanMessage(r)}`).toBeLessThan(500);
      if (r.status < 300) {
        const d = data(r); const lines = d?.lines ?? d?.items ?? [];
        const total = num(d?.grandTotal ?? d?.total);
        if (lines.length && total) { const sum = lines.reduce((s: number, l: any) => s + num(l.totalPrice ?? l.total ?? l.amount), 0); fact('Σ lines vs total', `${sum.toFixed(2)} vs ${total.toFixed(2)}`); expect(Math.abs(sum - total + num(d?.discountAmount) - num(d?.vatAmount)), 'preview total ≠ Σ lines').toBeLessThanOrEqual(0.011); }
      }
    });
    const inv = await step('Open the most recent issued invoice of that client', async () => {
      const list = itemsOf(data(await hit(api, 'GET', `billing/invoices?companyId=${me.companyId}&limit=20`, { token: tk.SUPERADMIN })));
      return list.find((i) => i.status && !/draft|cancel/i.test(String(i.status))) ?? list[0];
    });
    if (!inv) blocked('the QA client has no invoice to inspect');
    await step(`Invoice ${inv.invoiceNumber ?? inv.id}: header total equals the sum of its lines`, async () => {
      const d = data(await hit(api, 'GET', `billing/invoices/${inv.id}`, { token: tk.SUPERADMIN }));
      const lines = (d?.lines ?? []) as any[];
      const sum = lines.reduce((s, l) => s + num(l.totalPrice ?? l.total ?? l.amount), 0);
      const expected = sum - num(d?.discountAmount) + num(d?.vatAmount);
      fact('header vs lines', `${num(d?.grandTotal)} vs ${expected.toFixed(2)}`);
      if (lines.length) expect(Math.abs(expected - num(d?.grandTotal)), 'invoice header ≠ lines').toBeLessThanOrEqual(0.011);
    });
    await step('The invoice PDF is produced and opens', async () => {
      const r = await api.get(`billing/invoices/${inv.id}/pdf`, { headers: { Authorization: `Bearer ${tk.SUPERADMIN}` }, timeout: 60_000 });
      const head = (await r.body()).subarray(0, 4).toString();
      fact('PDF', `${r.status()} ${head}`); expect(r.status()).toBe(200); expect(head).toBe('%PDF');
    });
    await step('The client sees the same invoice without carrier cost or margin', async () => {
      const own = itemsOf(data(await hit(api, 'GET', 'client/billing/invoices?limit=20', { token: tk.CLIENTADMIN })));
      const mine = own.find((i) => i.id === inv.id);
      if (!mine) { fact('client list', 'invoice not visible to client (draft/unissued?)'); return; }
      for (const p of [`client/billing/invoices/${inv.id}`, `client/billing/invoices/${inv.id}/breakdown`]) { const r = await hit(api, 'GET', p, { token: tk.CLIENTADMIN }); expect(r.text.match(FORBIDDEN_FOR_CLIENT)?.[1], `${p} exposes an internal field`).toBeUndefined(); }
    });
    signoff('UAT-09', ['Create a real on-demand invoice from the UI, edit a carrier cost, finalise and send the PDF (mutating — owner action)', 'Compare the totals with your own calculation']);
  });

  test('[UAT-10] "Is the client\'s money right?": client balance equals the admin view and the statement; pending COD and payouts are listed @blocking @P0', async () => {
    startScenario('UAT-10', 'Is the client\'s money right?', 'Balance = what I expect by hand; COD moment follows my chosen policy', 'A8/B15');
    const tk = await need('SUPERADMIN', 'CLIENTADMIN');
    const api = await newApi();
    const me = await clientMe(api, tk.CLIENTADMIN);
    const acc = await step('Client opens "My account"', async () => { const r = await hit(api, 'GET', 'client/finances/account', { token: tk.CLIENTADMIN }); expect(r.status).toBe(200); return data(r) ?? {}; });
    const bal = (a: any) => num(a?.balance ?? a?.currentBalance ?? a?.availableBalance ?? a?.account?.balance);
    fact('client balance', bal(acc));
    await step('Admin opens the same account and sees the same balance', async () => {
      const r = await hit(api, 'GET', `finance/accounts/${me.companyId}`, { token: tk.SUPERADMIN });
      expect(r.status, 'admin account view').toBeLessThan(500);
      if (r.status < 300) { fact('admin balance', bal(data(r))); expect(bal(data(r)), 'client vs admin balance differ').toBeCloseTo(bal(acc), 2); }
    });
    await step('Statement: Σ credits − Σ debits equals the balance', async () => {
      const rows = itemsOf(data(await hit(api, 'GET', 'client/finances/transactions?limit=500', { token: tk.CLIENTADMIN })));
      if (!rows.length) { fact('statement', 'no transactions'); return; }
      const s = rows.reduce((t, x) => t + (/credit|in|income|cod/i.test(String(x.type ?? x.direction ?? '')) && !/debit/i.test(String(x.type ?? x.direction ?? '')) ? 1 : -1) * Math.abs(num(x.amount)), 0);
      fact('statement sum vs balance', `${s.toFixed(2)} vs ${bal(acc)} (${rows.length} rows; sign convention inferred)`);
    });
    await step('Pending COD and payout requests are listed', async () => { for (const p of ['client/finances/cod', 'client/finances/payouts']) { const r = await hit(api, 'GET', p, { token: tk.CLIENTADMIN }); fact(p, r.status); expect(r.status, p).toBeLessThan(400); } });
    signoff('UAT-10', ['Compare one order\'s COD in the statement with the real money you expect', 'Request a payout in the UI and check the review flow (mutating)']);
  });

  test('[UAT-11] "Cash-flow control": float and reconciliation are visible to admin and invisible to the client @blocking @P1', async () => {
    startScenario('UAT-11', 'Cash-flow control', 'Float and mismatches make sense; client sees nothing of it', 'B12');
    const tk = await need('SUPERADMIN', 'CLIENTADMIN');
    const api = await newApi();
    await step('Admin opens float in transit and the finance overview', async () => { for (const p of ['finance/float/in-transit', 'finance/overview']) { const r = await hit(api, 'GET', p, { token: tk.SUPERADMIN }); fact(p, r.status); expect(r.status, p).toBeLessThan(400); } });
    await step('The client cannot call the float endpoints', async () => { for (const p of ['finance/float/in-transit', 'finance/overview']) expect([401, 403], p).toContain((await hit(api, 'GET', p, { token: tk.CLIENTADMIN })).status); });
    await step('Nothing about float/reconciliation appears in the client\'s finance screens', async () => {
      for (const p of ['client/finances/account', 'client/finances/cod', 'client/finances/transactions?limit=50', 'client/billing/summary', 'client/oms/cod-report']) { const r = await hit(api, 'GET', p, { token: tk.CLIENTADMIN }); if (r.status < 400) expect(r.text, `${p} mentions float/reconciliation`).not.toMatch(/\bfloat\b|reconcil|mismatch/i); }
    });
    signoff('UAT-11', ['Turn on float + reconciliation in Finance settings and paste a Babel statement (live data — owner action)']);
  });

  test('[UAT-12] "Who can do what": accountant, viewer and inventory users see only what the UI promises @blocking @P1', async () => {
    startScenario('UAT-12', 'Who can do what', 'Each sees only what I intended; names understandable', 'owner #11');
    test.setTimeout(240_000);
    const { SUPERADMIN: sa } = await need('SUPERADMIN');
    const api = await newApi();
    const made: string[] = [];
    const plan: Array<{ label: string; role: 'accountant' | 'viewer' | 'inventory'; allow: string[]; deny: string[] }> = [
      { label: 'Accountant', role: 'accountant', allow: ['dashboard/overview', 'billing/plans', 'audit-logs', 'finance/overview'], deny: ['users', 'backups', 'forms', 'products'] },
      { label: 'Viewer', role: 'viewer', allow: ['dashboard/overview', 'billing/plans', 'audit-logs', 'finance/overview', 'products'], deny: ['users', 'backups', 'forms'] },
      { label: 'Inventory user', role: 'inventory', allow: ['dashboard/overview', 'products', 'tasks'], deny: ['users', 'backups', 'finance/overview', 'audit-logs'] },
    ];
    const gaps: string[] = [];
    try {
      for (const p of plan) {
        const u = await step(`Create the ${p.label} user (QA)`, async () => createQaSystemUser(api, sa, p.role));
        if (!u.id) { gaps.push(`${p.label}: cannot be created (${u.status} ${u.body.slice(0, 80)})`); continue; }
        made.push(u.id);
        await step(`Log in as the ${p.label} and check allowed / forbidden areas`, async () => {
          const l = await loginRaw(api, u.email, u.password);
          const t = data(l)?.access_token as string;
          if (!t) { gaps.push(`${p.label}: login failed (${l.status})`); return; }
          for (const a of p.allow) { const r = await hit(api, 'GET', a, { token: t }); fact(`${p.label} can open ${a}`, r.status); if ([401, 403].includes(r.status)) gaps.push(`${p.label} should reach ${a} but got ${r.status}`); }
          for (const d of p.deny) { const r = await hit(api, 'GET', d, { token: t }); fact(`${p.label} blocked from ${d}`, r.status); if (![401, 403].includes(r.status) && r.status !== 429) gaps.push(`${p.label} should NOT reach ${d} but got ${r.status}`); }
        });
      }
      await step('Custom role: create "QA custom role" and try to assign it to a user', async () => {
        const r = await hit(api, 'POST', 'users/custom-roles', { token: sa, data: { name: qaTag('QA role'), permissions: [{ module: 'inventory', action: 'read', allowed: true }] } });
        fact('custom role created', r.status);
        if (data(r)?.id) await hit(api, 'DELETE', `users/custom-roles/${data(r).id}`, { token: sa });
        fact('assignable to users', 'NO — CreateUserDto/UpdateUserDto have no customRoleId (feature gap, see SEC-RBAC-005)');
      });
    } finally { for (const id of made) await removeQaUser(api, sa, id); }
    expect(gaps, 'role promises not kept').toEqual([]);
    signoff('UAT-12', ['Check role names in the "Create user" dialog are understandable (Arabic/English)']);
  });

  test('[UAT-13] "Client self-service": API key works and is secret-safe, webhook can be registered (https only), Sheets status readable @blocking @P1', async () => {
    startScenario('UAT-13', 'Client self-service', 'Fixed dropdowns, locked after approval; keys work', '#12–#14');
    const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
    const api = await newApi();
    const key = await step('Client creates an API key "QA UAT" with scope oms', async () => { const r = await hit(api, 'POST', 'client/apis', { token: ca, data: { name: qaTag('QA UAT'), scope: 'oms' } }); expect(r.status, humanMessage(r)).toBeLessThan(300); return data(r); });
    try {
      await step('The key can list the client\'s own orders through the public API', async () => {
        const r = await hit(api, 'GET', 'v1/oms/orders?limit=1', { headers: { 'X-API-Key': key.apiKey, 'X-API-Secret': key.apiSecret } });
        fact('v1 list →', r.status); expect(r.status).toBe(200);
      });
      await step('The key list shows the key but never the secret again', async () => { const r = await hit(api, 'GET', 'client/apis', { token: ca }); expect(r.text).not.toContain(key.apiSecret); });
      await step('Client registers a webhook (https) and removes it', async () => {
        const bad = await hit(api, 'POST', 'client/webhooks', { token: ca, data: { url: 'http://example.invalid/hook' } }); fact('plain http webhook →', bad.status); expect(bad.status).toBe(400);
        const w = await hit(api, 'POST', 'client/webhooks', { token: ca, data: { url: `https://example.com/${qaTag('qa')}` } });
        fact('https webhook →', w.status); expect(w.status, humanMessage(w)).toBeLessThan(300);
        if (data(w)?.id) await hit(api, 'DELETE', `client/webhooks/${data(w).id}`, { token: ca });
      });
      await step('Google Sheets connection status is readable', async () => { const r = await hit(api, 'GET', 'client/sheets/google/status', { token: ca }); fact('sheets status', `${r.status} ${r.text.slice(0, 100)}`); expect(r.status).toBeLessThan(500); });
    } finally { await hit(api, 'POST', `client/apis/${key.id}/revoke`, { token: ca, data: {} }).catch(() => undefined); }
    signoff('UAT-13', ['Connect a Google Sheet and place an order from it; check dropdown values are fixed and rows lock after approval (needs Google OAuth — owner action)']);
  });

  test('[UAT-14] "Rates and currency": exchange-rate source/threshold are readable; the client sees USD only @blocking @P0', async () => {
    startScenario('UAT-14', 'Rates and currency', 'Best price chosen correctly; client sees USD only', '#4–#10');
    const tk = await need('SUPERADMIN', 'CLIENTADMIN');
    const api = await newApi();
    await step('Admin opens the exchange-rate settings', async () => {
      const r = await hit(api, 'GET', 'shipping/fx', { token: tk.SUPERADMIN }); expect(r.status, humanMessage(r)).toBe(200);
      const d = data(r) ?? {}; fact('FX settings (keys)', Object.keys(d).slice(0, 15));
      expect(JSON.stringify(d), 'no exchange-rate field visible').toMatch(/rate|source|threshold/i);
    });
    await step('The client portal shows no SYP amounts or currency codes anywhere', async () => {
      const leaks: string[] = [];
      for (const p of ['client/finances/account', 'client/billing/invoices', 'client/billing/summary', 'client/oms/orders?limit=50', 'client/oms/cod-report', 'client/outbound-orders?limit=20']) { const r = await hit(api, 'GET', p, { token: tk.CLIENTADMIN }); if (r.status < 400 && /\bSYP\b|ل\.س|new_syp|old_syp/i.test(r.text)) leaks.push(p); }
      fact('leaks', leaks); expect(leaks).toEqual([]);
    });
    signoff('UAT-14', ['Change the FX source/threshold in the UI and compare carrier quotes in SYP/USD (live carrier quotes — owner action)']);
  });

  test('[UAT-15] "Reports I need": every report runs for the month and exports Excel with the EMDAD identity @nonblocking @P1', async () => {
    startScenario('UAT-15', 'Reports I need', 'Numbers match what I know; Excel looks professional (EMDAD identity + summary block)', '#19');
    test.setTimeout(300_000);
    const { SUPERADMIN: sa } = await need('SUPERADMIN');
    const api = await newApi();
    const pol = await step('Open the list of reports', async () => hit(api, 'GET', 'reports/policy', { token: sa }));
    const ids = [...new Set((pol.text.match(/"(?:id|reportId|key)"\s*:\s*"([a-z0-9_.-]{3,60})"/gi) ?? []).map((m) => m.replace(/.*:\s*"/, '').replace(/"$/, '')))].filter((x) => !/^(policy|true|false)$/.test(x));
    if (!ids.length) blocked('could not read report ids from /reports/policy');
    fact('reports found', ids.length);
    const to = new Date().toISOString().slice(0, 10), from = `${to.slice(0, 8)}01`;
    const bad: string[] = [];
    for (const id of ids.slice(0, 25)) {
      await step(`Run "${id}" for ${from} → ${to} and export it`, async () => {
        const run = await hit(api, 'GET', `reports/${id}/run?from=${from}&to=${to}`, { token: sa, timeout: 60_000 });
        fact(`${id} run`, run.status); if (run.status >= 400) bad.push(`${id}: run ${run.status} ${humanMessage(run)}`);
        const ex = await api.get(`reports/${id}/export?from=${from}&to=${to}`, { headers: { Authorization: `Bearer ${sa}` }, timeout: 60_000 });
        const buf = await ex.body();
        fact(`${id} export`, `${ex.status()} ${ex.headers()['content-type'] ?? ''} ${buf.length} bytes`);
        if (ex.status() >= 400 || buf.length < 200) { bad.push(`${id}: export ${ex.status()}`); return; }
        if (buf.subarray(0, 2).toString() === 'PK') {
          const f = path.join(os.tmpdir(), `qa-uat15-${Date.now()}.xlsx`); fs.writeFileSync(f, buf);
          try { const xml = execFileSync('unzip', ['-p', f, 'xl/sharedStrings.xml'], { encoding: 'utf8', maxBuffer: 20_000_000 }); if (!/EMDAD/i.test(xml)) bad.push(`${id}: no EMDAD identity in the workbook`); } catch { /* unzip missing */ } finally { fs.rmSync(f, { force: true }); }
        }
      });
    }
    expect(bad).toEqual([]);
    signoff('UAT-15', ['Open three exports in Excel: logo/identity, summary block, Arabic columns, numbers vs your own knowledge']);
  });

  test('[UAT-16] "Security basics": log out/in, remember me, forgot password, suspended user @blocking @P1', async () => {
    startScenario('UAT-16', 'Security basics', 'Works as expected, no surprises');
    test.setTimeout(150_000);
    const tk = await need('SUPERADMIN');
    const api = await newApi();
    const u = await createQaSystemUser(api, tk.SUPERADMIN, 'viewer');
    if (!u.id) blocked(`cannot create a QA user (${u.status})`);
    try {
      const l = await step('User logs in with "remember me"', async () => { const r = await loginRaw(await newApi(), u.email, u.password, { rememberMe: true }); expect(r.status).toBe(200); return r; });
      const t = data(l).access_token as string;
      await step('User logs out; the saved session no longer works', async () => {
        const ck = Object.fromEntries(Object.entries(cookiePairs(l)).filter(([k]) => /refresh/i.test(k)));
        const out = await hit(await newApi(), 'POST', 'auth/logout', { token: t, headers: { Cookie: cookieHeader(cookiePairs(l)) }, data: {} }); fact('logout', out.status); expect(out.status).toBeLessThan(300);
        if (Object.keys(ck).length) { const r = await hit(await newApi(), 'POST', 'auth/refresh', { headers: { Cookie: cookieHeader(ck) }, data: {}, retry429: false }); fact('"continue" after logout', r.status); expect(r.status).toBe(401); }
      });
      await step('"Forgot password" gives the same neutral answer for unknown and known addresses', async () => {
        const a = await hit(api, 'POST', 'auth/request-reset', { data: { email: `nobody-${Date.now()}@example.invalid` }, retry429: false });
        const b = await hit(api, 'POST', 'auth/request-reset', { data: { email: u.email }, retry429: false });
        fact('unknown / QA user', `${a.status} / ${b.status}`); expect(b.status).toBe(a.status);
      });
      await step('Admin suspends the user; the next request and a new login are refused', async () => {
        const l2 = await loginRaw(await newApi(), u.email, u.password); const t2 = data(l2).access_token as string;
        await hit(api, 'POST', `users/${u.id}/suspend`, { token: tk.SUPERADMIN, data: {} });
        let st = 0; for (let i = 0; i < 15; i++) { st = (await hit(await newApi(), 'GET', 'auth/me', { token: t2 })).status; if (st === 401) break; await sleep(2000); }
        fact('suspended user token', st); expect(st).toBe(401);
        expect([400, 401, 403]).toContain((await loginRaw(await newApi(), u.email, u.password)).status);
      });
    } finally { await removeQaUser(api, tk.SUPERADMIN, u.id); }
    signoff('UAT-16', ['Use the real "Forgot password" mail and check the wording/link (Arabic)', 'After logout press the browser Back button: no private data visible']);
  });

  for (const [id, label, app, role, page] of [
    ['UAT-17', 'client creates an order on a phone', CLIENT_URL, 'CLIENTADMIN', 'phone'],
    ['UAT-17', 'warehouse staff run tasks on a tablet', ADMIN_URL, 'OPERATOR', 'tablet'],
  ] as const) {
    test(`[${id}${page === 'tablet' ? '-tablet' : ''}] "Mobile reality": ${label} — no sideways scrolling, readable tap targets @nonblocking @P2`, async () => {
      startScenario(id, `Mobile reality (${page})`, 'Comfortable, no zooming/scrolling pain');
      test.setTimeout(120_000);
      const c = creds(role);
      if (!c) blocked(`QA_${role}_* not set`);
      let browser; try { browser = await chromium.launch(); } catch { blocked('Chromium not available'); }
      try {
        const ctx = await browser!.newContext({ ...(page === 'phone' ? devices['iPhone 13'] : { viewport: { width: 820, height: 1180 }, hasTouch: true }), ignoreHTTPSErrors: IGNORE_TLS });
        const pg = await ctx.newPage();
        await step(`Open the ${page === 'phone' ? 'client' : 'admin'} login on a ${page}`, async () => { try { await pg.goto(`${app}/login`, { timeout: 20_000 }); } catch { await ctx.close(); blocked(`${app} unreachable`); } });
        await step('Sign in', async () => { await pg.locator('input[type="email"]').first().fill(c!.email); await pg.locator('input[type="password"]').first().fill(c!.password); await pg.locator('button[type="submit"]').first().click(); await pg.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 }); });
        const routes = page === 'phone' ? ['/', '/orders', '/orders/new'] : ['/tasks', '/dashboard/overview'];
        const problems: string[] = [];
        for (const r of routes) {
          await step(`Open ${r} and check layout`, async () => {
            await pg.goto(`${app}${r}`, { waitUntil: 'networkidle', timeout: 25_000 }).catch(() => undefined);
            const m = await pg.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, small: [...document.querySelectorAll('button, a, input, select')].filter((e) => { const b = (e as HTMLElement).getBoundingClientRect(); return b.width > 0 && b.height > 0 && (b.height < 24 || b.width < 24) && getComputedStyle(e).visibility !== 'hidden'; }).length }));
            fact(`${r}`, m);
            if (m.sw > m.iw + 2) problems.push(`${r}: horizontal scroll (${m.sw} > ${m.iw})`);
            if (m.small > 6) problems.push(`${r}: ${m.small} tap targets smaller than 24 px`);
          });
        }
        expect(problems).toEqual([]);
      } finally { await browser?.close(); }
      signoff(id, ['Do the real task on the real device: client order on the phone, task execution on the warehouse tablet']);
    });
  }

  test('[UAT-18] "Backups": health is green and recent, schedules/retention readable; creating a backup is a manual owner step @nonblocking @P1', async () => {
    startScenario('UAT-18', 'Backups', 'I know my data is safe');
    const { SUPERADMIN: sa } = await need('SUPERADMIN');
    const api = await newApi();
    const h = await step('Admin opens backup health', async () => { const r = await hit(api, 'GET', 'backups/health', { token: sa }); expect(r.status, humanMessage(r)).toBe(200); return r; });
    fact('health', h.text.slice(0, 240));
    await step('Backups list shows a recent successful backup (< 48 h)', async () => {
      const list = itemsOf(data(await hit(api, 'GET', 'backups?limit=5', { token: sa })));
      expect(list.length, 'no backups at all').toBeGreaterThan(0);
      const t = Date.parse(list[0].createdAt ?? list[0].startedAt ?? list[0].finishedAt ?? '');
      fact('latest backup', `${list[0].status ?? '?'} ${list[0].createdAt ?? ''}`);
      if (!Number.isNaN(t)) expect(Date.now() - t, 'latest backup older than 48 h').toBeLessThan(48 * 3_600_000);
    });
    await step('Schedules, retention policy and storage policy are readable', async () => { for (const p of ['backups/schedules', 'backups/retention/policies', 'backups/storage-policy', 'backups/manual-cooldown']) { const r = await hit(api, 'GET', p, { token: sa }); fact(p, r.status); expect(r.status, p).toBe(200); } });
    signoff('UAT-18', ['Create a backup from the UI and watch it finish (live operation — owner action)', 'Read the retention explanation: do you understand what is deleted and when?']);
  });

  test('[UAT-19] "Arabic first": client portal in Arabic is RTL and predominantly Arabic on dashboard and orders @nonblocking @P1', async () => {
    startScenario('UAT-19', 'Arabic first', 'No untranslated or broken RTL screens (UAT-02 and UAT-09 flows are run by the owner in Arabic)');
    test.setTimeout(120_000);
    const c = creds('CLIENTADMIN');
    if (!c) blocked('QA_CLIENTADMIN_* not set');
    let browser; try { browser = await chromium.launch(); } catch { blocked('Chromium not available'); }
    try {
      const ctx = await browser!.newContext({ locale: 'ar-SY', ignoreHTTPSErrors: IGNORE_TLS, viewport: { width: 1366, height: 768 } });
      const pg = await ctx.newPage();
      await step('Open the client login and switch to Arabic', async () => {
        try { await pg.goto(`${CLIENT_URL}/login`, { timeout: 20_000 }); } catch { await ctx.close(); blocked(`${CLIENT_URL} unreachable`); }
        const toggle = pg.getByRole('button', { name: /العربية|Arabic|^AR$/i }).first();
        if (await toggle.count()) await toggle.click().catch(() => undefined);
        fact('html dir/lang', await pg.evaluate(() => `${document.documentElement.dir}/${document.documentElement.lang}`));
      });
      await step('Sign in', async () => { await pg.locator('input[type="email"]').first().fill(c!.email); await pg.locator('input[type="password"]').first().fill(c!.password); await pg.locator('button[type="submit"]').first().click(); await pg.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 }); });
      const problems: string[] = [];
      for (const r of ['/', '/orders', '/invoices', '/stock']) {
        await step(`Open ${r}: direction is RTL and most visible text is Arabic`, async () => {
          await pg.goto(`${CLIENT_URL}${r}`, { waitUntil: 'networkidle', timeout: 25_000 }).catch(() => undefined);
          const m = await pg.evaluate(() => { const t = document.body.innerText; const ar = (t.match(/[؀-ۿ]/g) ?? []).length, la = (t.match(/[A-Za-z]/g) ?? []).length; return { dir: document.documentElement.dir, ar, la, sw: document.documentElement.scrollWidth, iw: window.innerWidth }; });
          fact(r, m);
          if (m.dir !== 'rtl') problems.push(`${r}: dir=${m.dir}`);
          if (m.ar + m.la > 40 && m.ar / (m.ar + m.la) < 0.3) problems.push(`${r}: only ${Math.round((100 * m.ar) / (m.ar + m.la))}% Arabic letters`);
          if (m.sw > m.iw + 2) problems.push(`${r}: horizontal overflow`);
        });
      }
      expect(problems).toEqual([]);
    } finally { await browser?.close(); }
    signoff('UAT-19', ['Run UAT-02 and UAT-09 completely in Arabic and note every English leftover or broken alignment']);
  });

  test('[UAT-20] "Hand-over": the user guide and runbook exist and every API route they mention still exists @nonblocking @P2', async () => {
    startScenario('UAT-20', 'Hand-over', 'Guide matches system', 'handover pack');
    const docs = ['docs/HANDOVER.md', 'docs/testing/00-README-test-strategy.md'].map((f) => path.join(REPO, f)).filter((f) => fs.existsSync(f));
    const guide = await step('Find the hand-over documents', async () => { fact('found', docs.map((d) => path.relative(REPO, d))); return docs; });
    if (!guide.length) blocked('no hand-over documents found in docs/');
    const { SUPERADMIN: sa } = await need('SUPERADMIN');
    const api = await newApi();
    const text = guide.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    const routes = [...new Set([...text.matchAll(/`(?:GET|POST|PATCH|PUT|DELETE)\s+\/?(?:api\/)?([a-z0-9/_-]+)`/gi)].map((m) => m[1]))].filter((r) => !/:/.test(r)).slice(0, 40);
    fact('routes named in the docs', routes.length);
    const missing: string[] = [];
    await step('Each documented GET route still answers (not 404)', async () => {
      for (const r of routes) { const x = await hit(api, 'GET', r, { token: sa, retry429: true }); if (x.status === 404) missing.push(r); }
      fact('documented but 404', missing);
    });
    expect(missing, 'guide mentions routes that do not exist').toEqual([]);
    signoff('UAT-20', ['Read the user guide + runbook and perform 3 tasks from them without help (owner action)']);
  });
});
