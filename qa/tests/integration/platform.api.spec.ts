import { test, expect } from '@playwright/test';
import { newApi, ZERO_UUID } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import { as, list, unwrap, hasSql, sql, noFixture, LEAK_RE } from './_helpers';
import fs from 'node:fs';
import path from 'node:path';
const endpoints: any[] = JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/endpoints.json'), 'utf8'));

/** 03 §2.6 Platform. Never touches backups create/restore/retention/cleanup (forbidden for the suite). */
test.describe('IT-PLT platform', () => {
  test('[IT-PLT-001] audit: every mutating endpoint writes an audit row (list endpoints lacking audit) @nonblocking @P2', async () => {
    note('S: IT-PLT-001', 'audit-logs readable with actor/action fields; per-endpoint audit coverage requires mutation fixtures', ['A-FIXTURE']);
    const s = await as('SUPERADMIN');
    const rows = await list(s.api, s.h, 'audit-logs?limit=20');
    expect(rows.length, 'no audit rows at all on staging').toBeGreaterThan(0);
    const mut = endpoints.filter((e) => e.method !== 'GET').length;
    noFixture(`drive each of ${mut} mutating endpoints and diff audit rows`);
  });
  test('[IT-PLT-002] notifications: list + mark-read round trip (admin) @nonblocking @P1', async () => {
    note('S: 03 §2.6', 'GET 200; read-all idempotent; realtime emit needs a websocket client', ['A-FIXTURE']);
    const s = await as('SUPERADMIN');
    const r = await s.api.get('notifications?limit=5', { headers: s.h });
    expect(r.status()).toBe(200);
    noFixture('event trigger + websocket client for generation/emit; read/unread covered by page tests');
  });
  test('[IT-PLT-003] websocket (realtime): auth on connect, tenant rooms, reconnect, ordering @nonblocking @P1', async () => {
    note('C: realtime gateway', 'unauthenticated connect refused', ['A-FIXTURE']);
    const api = await newApi();
    expect((await api.get('realtime/version')).status(), 'realtime REST without token').toBe(401);
    noFixture('socket.io client for connect/rooms/ordering');
  });
  test('[IT-PLT-004] backups: pg_dump size>0, checksum, one-use download token, schedule, health; restore only into scratch DB @nonblocking @P1', async () => {
    note('S: safety rule (no backups/restore/cleanup in suite)', 'read-only: GET /backups/health responds 200', ['A-BACKUP']);
    const s = await as('SUPERADMIN');
    const r = await s.api.get('backups/health', { headers: s.h });
    expect(r.status(), 'backup health').toBeLessThan(500);
    blocked('create/download/restore are forbidden for this suite; run manually against a scratch DB');
  });
  test('[IT-PLT-005] PDF generation per template EN+AR: non-empty, Arabic font embedded, text layer assertions @nonblocking @P1', async () => {
    note('S: 03 §2.6', 'each template returns %PDF, size>1KB, pdftotext contains expected labels', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('one QA document per template (GRN, DN, contract, invoice, waybill, picking, packing, COD, instructions)');
  });
  test('[IT-PLT-006] media/images: upload, size/type guard, tenant-scoped download @nonblocking @P2', async () => {
    note('S: 03 §2.6', 'oversize/wrong type refused; other tenant cannot download', ['A-FIXTURE']);
    await as('CLIENTADMIN');
    noFixture('multipart upload helper + 2 tenants');
  });
  test('[IT-PLT-007] public forms endpoint: validation, HTML escape, no 5xx on junk @blocking @P1', async () => {
    note('C: POST /forms/submit (public)', 'empty/invalid body → 400 with message; script tags never reflected raw; never 5xx', ['A-FORMS']);
    const api = await newApi();
    const bad: string[] = [];
    const empty = await api.post('forms/submit', { data: {} });
    if (empty.status() !== 400) bad.push(`empty → ${empty.status()}`);
    const junk = await api.post('forms/submit', { data: { name: '<script>alert(1)</script>', email: 'x', message: 'x'.repeat(100_000) } });
    if (junk.status() >= 500) bad.push(`junk → ${junk.status()}`);
    if ((await junk.text()).includes('<script>alert(1)</script>')) bad.push('script tag reflected raw');
    expect(bad).toEqual([]);
  });
  test('[IT-PLT-008] observability: /ops/health/live + ready 200 without auth; diagnostics/policy protected @blocking @P0', async () => {
    note('C: observability controller', 'live/ready 200; ops/diagnostics + ops/policy 401 without token; DB/Redis-down not-ready needs fault injection', ['A-FIXTURE']);
    const api = await newApi();
    expect((await api.get('ops/health/live')).status()).toBe(200);
    expect((await api.get('ops/health/ready')).status()).toBe(200);
    expect((await api.get('ops/diagnostics')).status()).toBe(401);
    expect((await api.get('ops/policy')).status()).toBe(401);
  });
  test('[IT-PLT-009] migrations/RLS: every tenant table has RLS enabled + a policy (pg_policies vs table list) @blocking @P0', async () => {
    note('S: IT-PLT-009 / IT-INV-008', 'all public tables with company_id column have relrowsecurity and ≥1 policy', ['A-RLS']);
    if (!hasSql()) blocked('QA_DATABASE_URL not set');
    const rows = sql(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
      join information_schema.columns col on col.table_schema='public' and col.table_name=c.relname and col.column_name='company_id'
      where n.nspname='public' and c.relkind in ('r','p') and (not c.relrowsecurity or not exists (select 1 from pg_policies p where p.schemaname='public' and p.tablename=c.relname))`);
    expect(rows.map((r) => r[0]), 'tenant tables without RLS/policy').toEqual([]);
  });
  test('[IT-PLT-010] Redis down: graceful degradation (cache bypass, websocket fallback) @nonblocking @P2', async () => {
    note('S: 03 §2.6', 'app stays ready; no 5xx on reads', ['A-FAULT']);
    blocked('fault injection (stopping Redis on staging) is not permitted from the suite');
  });
  test('[IT-PLT-011] cron inventory: schedules idempotent, no overlap (distributed lock) @nonblocking @P2', async () => {
    note('S: 03 §2.6', 'each @Cron handler safe to call twice; leader lock present', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('direct handler invocation harness (backend unit tests own this)');
  });
  test('[IT-PLT-012] secrets: error bodies carry no stack/SQL/secret; log scan is owner-tracked @blocking @P0', async () => {
    note('S: security 09', 'malformed requests return clean envelope without stack/SQL/connection strings', ['A-SECRETS']);
    const api = await newApi();
    const probes = [await api.get(`products/${ZERO_UUID}`), await api.post('auth/login', { data: { email: { $ne: 1 }, password: [1] } }), await api.get("products?search='%22%3B--")];
    for (const r of probes) { expect(r.status()).toBeLessThan(500); expect(await r.text()).not.toMatch(LEAK_RE); }
    const s = await as('SUPERADMIN');
    const r = await s.api.get(`products?limit=abc&page=-1`, { headers: s.h });
    expect(r.status()).toBeLessThan(500);
    expect(await r.text()).not.toMatch(LEAK_RE);
  });
});
