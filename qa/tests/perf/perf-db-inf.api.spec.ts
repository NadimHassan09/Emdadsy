import { test, expect, type APIRequestContext } from '@playwright/test';
import tls from 'node:tls';
import { newApi, login, auth, unwrap, itemsOf } from '../../lib/api';
import { ADMIN_URL, IGNORE_TLS } from '../../lib/env';
import { note, blocked } from '../../lib/tags';
import { sampleGet, pct } from './_perf';

// covers: PERF-DB-001…006, PERF-INF-001…005 — only via API/ops read endpoints; anything needing a server shell is BLOCKED(needs infra access)
let api: APIRequestContext; let tok: string | null = null;
test.beforeAll(async () => { api = await newApi(); tok = await login(api, 'SUPERADMIN'); });
test.afterAll(async () => { await api?.dispose(); });
const need = () => { if (!tok) blocked('QA_SUPERADMIN_EMAIL/PASSWORD not set'); return tok as string; };
const INFRA = 'needs infra access (psql / pm2 / nginx shell on the VPS)';

test('[PERF-DB-001] top-30 slow queries via pg_stat_statements + EXPLAIN @nonblocking @P1', async () => {
  note('S: 08 PERF-DB-001', 'no seq scan on >10k-row tables; missing indexes listed', ['A: DB not reachable through the API']);
  blocked(INFRA);
});
test('[PERF-DB-002] RLS overhead < 20% (with vs without withTenantRls) @nonblocking @P2', async () => {
  note('S: 08 PERF-DB-002', '< 20% overhead', ['A: proxy: company-scoped list vs unscoped list latency ratio is NOT equivalent, so direct SQL is required']);
  blocked(INFRA);
});
test('[PERF-DB-003] no long transactions > 5 s / lock waits @nonblocking @P1', async () => {
  note('S: 08 PERF-DB-003', 'none');
  blocked(INFRA);
});
test('[PERF-DB-004] bloat / autovacuum / audit growth projection @nonblocking @P2', async () => {
  note('S: 08 PERF-DB-004', 'dead tuple ratio low; projection within disk budget');
  blocked(INFRA);
});

test('[PERF-DB-005] connection pool: readiness stays responsive, DB check fast @nonblocking @P1', async () => {
  const t = need();
  note('S: 08 PERF-DB-005', '/ops/health/ready 200 p95 < 500ms (pool is not saturated at idle); saturation behaviour itself needs load → partial', ['A: saturation requires shell/pg_stat_activity']);
  const s = await sampleGet(api, '/ops/health/ready', t, 10);
  test.info().annotations.push({ type: 'measured', description: `p95=${pct(s.ms, 95)}ms codes=${[...new Set(s.status)]}` });
  expect(s.status.every((c) => c === 200)).toBeTruthy();
  expect(pct(s.ms, 95)).toBeLessThan(500);
});

test('[PERF-DB-006] backup duration/size recorded and within window @nonblocking @P2', async () => {
  const t = need();
  note('S: 08 PERF-DB-006', 'latest completed backup has size>0 and duration < 30 min; ×10 growth/restore time needs infra', ['A: /backups list exposes sizeBytes + started/finished timestamps']);
  const r = await api.get('backups?limit=10', { headers: auth(t) });
  if (r.status() !== 200) blocked(`backups list HTTP ${r.status()}`);
  const items = itemsOf(unwrap(await r.json()));
  const done = items.find((b: any) => /complete|success/i.test(String(b.status)));
  if (!done) blocked('no completed backup on staging to measure');
  const size = Number(done.sizeBytes ?? done.size ?? done.bytesWritten ?? 0);
  const a = Date.parse(done.startedAt ?? done.createdAt); const b = Date.parse(done.finishedAt ?? done.completedAt ?? done.updatedAt);
  test.info().annotations.push({ type: 'measured', description: `size=${size} durationMs=${b - a}` });
  expect(size).toBeGreaterThan(0);
  if (Number.isFinite(a) && Number.isFinite(b)) expect(b - a).toBeLessThan(30 * 60_000);
});

function alpn(url: string): Promise<string | false> {
  const u = new URL(url);
  return new Promise((res) => {
    const s = tls.connect({ host: u.hostname, port: Number(u.port || 443), servername: u.hostname, ALPNProtocols: ['h2', 'http/1.1'], rejectUnauthorized: !IGNORE_TLS }, () => { const p = s.alpnProtocol; s.end(); res(p || false); });
    s.on('error', () => res(false)); s.setTimeout(8000, () => { s.destroy(); res(false); });
  });
}

test('[PERF-INF-001] nginx: gzip/brotli on, HTTP/2 negotiated, keep-alive; body-size limit @nonblocking @P1', async () => {
  note('S: 08 PERF-INF-001', 'h2 via ALPN; JS/JSON compressed; keep-alive; client_max_body_size 25m consistent needs config (not asserted)', ['A: staging admin host reachable from the runner']);
  const proto = await alpn(ADMIN_URL);
  const home = await fetch(ADMIN_URL, { headers: { 'Accept-Encoding': 'gzip, br' } }).catch(() => null);
  if (!home && proto === false) blocked('admin host not reachable from this runner');
  const enc = home?.headers.get('content-encoding') ?? 'none';
  test.info().annotations.push({ type: 'measured', description: `alpn=${proto} content-encoding=${enc} connection=${home?.headers.get('connection')}` });
  expect.soft(proto).toBe('h2');
  expect(['gzip', 'br', 'zstd']).toContain(enc);
});
test('[PERF-INF-002] PM2 restart < 10 s, graceful shutdown, no 502 > 5 s @nonblocking @P2', async () => {
  note('S: 08 PERF-INF-002', '< 10 s; no 502 for > 5 s', ['A: restarting staging is destructive to other testers']);
  blocked(INFRA);
});
test('[PERF-INF-003] disk usage below alert threshold (staging 41% of 95.8 GB) @nonblocking @P2', async () => {
  const t = need();
  note('S: 08 PERF-INF-003', 'backup volume used < 80% (alert threshold); read from /backups/health diskStorage', ['A: 80% is the assumed alert threshold']);
  const r = await api.get('backups/health', { headers: auth(t) });
  if (r.status() !== 200) blocked(`backups/health HTTP ${r.status()}`);
  const d = unwrap(await r.json())?.diskStorage;
  if (!d?.totalBytes) blocked('health payload has no diskStorage');
  const used = 1 - d.availableBytes / d.totalBytes;
  test.info().annotations.push({ type: 'measured', description: `used=${(used * 100).toFixed(1)}%` });
  expect(used).toBeLessThan(0.8);
});
test('[PERF-INF-004] cron load at 01:18 (backup) vs user traffic @nonblocking @P3', async () => {
  note('S: 08 PERF-INF-004', 'no visible slowdown during backup window');
  blocked('needs to run at 01:18 server time with shell metrics: ' + INFRA);
});
test('[PERF-INF-005] backend RSS baseline / after load / after soak @nonblocking @P2', async () => {
  const t = need();
  note('S: 08 PERF-INF-005', 'RSS reported by /ops/diagnostics < 1.5 GB at idle; after-load/soak comparison needs infra', ['A: diagnostics may be disabled (404) → blocked']);
  const r = await api.get('ops/diagnostics', { headers: auth(t) });
  if (r.status() !== 200) blocked(`ops/diagnostics HTTP ${r.status()} (disabled or no role)`);
  const j = JSON.stringify(unwrap(await r.json()));
  const m = j.match(/"rss"\s*:\s*(\d+)/i);
  if (!m) blocked('diagnostics has no rss field');
  test.info().annotations.push({ type: 'measured', description: `rss=${m[1]}` });
  expect(Number(m[1])).toBeLessThan(1.5 * 1024 ** 3);
});
