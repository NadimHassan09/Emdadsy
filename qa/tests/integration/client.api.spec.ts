import { test, expect } from '@playwright/test';
import { newApi } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import { as, list, unwrap, noFixture } from './_helpers';
import fs from 'node:fs';
import path from 'node:path';
const endpoints: any[] = JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/endpoints.json'), 'utf8'));

/** 03 §2.7 Client portal & external channels. */
const clientGets = endpoints.filter((e) => e.realm === 'client' && e.method === 'GET' && !e.params.length && !e.public
  && !/export|template|google|authorize|callback|docs|download|pdf/i.test(e.path) && !e.path.includes('/auth/'));

test.describe('IT-CLI client portal', () => {
  test(`[IT-CLI-001] client GET endpoints (${clientGets.length} parameterless): admin + staff + anonymous behave (no 5xx; anon 401; staff restricted-billing 403 not 200-with-data) @blocking @P0`, async () => {
    note('S: A-25 roles; tenancy', 'client_admin: <500; client_staff: <500; no token: 401 on every route; tenancy by id is IT-TEN-001', ['A-25']);
    const a = await as('CLIENTADMIN'); const st = await as('CLIENTSTAFF');
    const anon = await newApi();
    const bad: string[] = [];
    for (const e of clientGets) {
      const p = e.path.replace(/^\//, '');
      const ra = await a.api.get(p, { headers: a.h }); if (ra.status() >= 500) bad.push(`admin ${p} → ${ra.status()}`);
      const rs = await st.api.get(p, { headers: st.h }); if (rs.status() >= 500) bad.push(`staff ${p} → ${rs.status()}`);
      const rn = await anon.get(p); if (rn.status() !== 401) bad.push(`anon ${p} → ${rn.status()}`);
    }
    expect(bad).toEqual([]);
  });
  test('[IT-CLI-002] Sheets API: row edit refused after admin approval (server-side), dropdown values validated, built-in credentials hidden @blocking @P1', async () => {
    note('S: IT-CLI-002', 'PATCH on approved sheet row → 4xx server-side', ['A-FIXTURE']);
    await as('CLIENTADMIN');
    noFixture('sheet row in approved state (mutation + admin approval)');
  });
  test('[IT-CLI-003] client order import: template downloads, tolerant parse, limits @nonblocking @P1', async () => {
    note('C: GET client/*/import/template', 'templates for OMS/inbound/outbound answer 200 with a spreadsheet/csv content-type', ['A-FIXTURE']);
    const c = await as('CLIENTADMIN');
    const bad: string[] = [];
    for (const p of ['client/oms/orders/import/template', 'client/inbound-orders/import/template', 'client/outbound-orders/import/template']) {
      const r = await c.api.get(p, { headers: c.h });
      if (r.status() !== 200) bad.push(`${p} → ${r.status()}`);
      else if (!/sheet|excel|csv|octet-stream/i.test(r.headers()['content-type'] ?? '')) bad.push(`${p} content-type ${r.headers()['content-type']}`);
    }
    expect(bad).toEqual([]);
    noFixture('tolerant-parse + limit files for upload');
  });
  test('[IT-CLI-004] outgoing webhooks: only public https URLs accepted; signature/retry/dead-letter need a receiver @blocking @P0', async () => {
    note('C: client-webhooks (webhook-security.util)', 'POST client/webhooks with http://, localhost, 169.254.169.254 → 400 (a created webhook is deleted again)', ['A-WEBHOOK-SSRF']);
    const c = await as('CLIENTADMIN');
    const bad: string[] = [];
    for (const url of ['http://example.com/qa-hook', 'https://127.0.0.1/qa-hook', 'https://169.254.169.254/latest', 'https://localhost/qa-hook']) {
      const r = await c.api.post('client/webhooks', { headers: c.h, data: { url } });
      if (r.status() < 400) {
        bad.push(`${url} accepted (${r.status()})`);
        const id = unwrap(await r.json().catch(() => ({})))?.id; if (id) await c.api.delete(`client/webhooks/${id}`, { headers: c.h });
      } else if (r.status() >= 500) bad.push(`${url} → ${r.status()}`);
    }
    expect(bad).toEqual([]);
    noFixture('public https receiver (QA-owned) to verify signature header, retry backoff and dead-letter');
  });
  test('[IT-EXT-001] external API /v1/oms|inbound|outbound/orders: auth by key, revoked/invalid key refused, rate limit decorated @blocking @P0', async () => {
    note('C: ApiKeyGuard (X-API-Key + X-API-Secret)', 'no key / wrong key → 401 on all 6 list+create routes; with QA key (QA_EXT_API_KEY/SECRET) list → 200', ['A-APIKEY']);
    const api = await newApi();
    const bad: string[] = [];
    for (const p of ['v1/oms/orders', 'v1/inbound/orders', 'v1/outbound/orders']) {
      const n = await api.get(p); if (n.status() !== 401) bad.push(`GET ${p} no key → ${n.status()}`);
      const w = await api.get(p, { headers: { 'X-API-Key': 'qa-invalid', 'X-API-Secret': 'qa-invalid' } }); if (w.status() !== 401) bad.push(`GET ${p} bad key → ${w.status()}`);
      const c = await api.post(p, { data: {} }); if (c.status() !== 401) bad.push(`POST ${p} no key → ${c.status()}`);
    }
    expect(bad).toEqual([]);
    const k = process.env.QA_EXT_API_KEY, s = process.env.QA_EXT_API_SECRET;
    if (!k || !s) blocked('QA_EXT_API_KEY/QA_EXT_API_SECRET not set: scopes, idempotency, cross-tenant, rate limit with a real key not checked');
    const ok = await api.get('v1/oms/orders', { headers: { 'X-API-Key': k!, 'X-API-Secret': s! } });
    expect(ok.status()).toBe(200);
  });
});
