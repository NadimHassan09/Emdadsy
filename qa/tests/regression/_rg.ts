import { test, type APIRequestContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { newApi, login, auth, unwrap, itemsOf } from '../../lib/api';
import { blocked } from '../../lib/tags';
import type { Role } from '../../lib/env';

/** Shared helpers for the regression pack (RG-*). Not a spec file. */
export const REPO = path.resolve(__dirname, '../../..');
export const src = (rel: string) => fs.readFileSync(path.join(REPO, rel), 'utf8');
export const has = (rel: string) => fs.existsSync(path.join(REPO, rel));
export const num = (v: unknown) => Number(String(v ?? '0'));

const tokens: Partial<Record<Role, string | null>> = {};
export type Ctx = { api: APIRequestContext; h: Record<string, string>; token: string };

/** Logged-in API context for a role; BLOCKED (never pass) when the role's env creds are missing. */
export async function as(role: Role): Promise<Ctx> {
  const api = await newApi();
  if (tokens[role] === undefined) tokens[role] = await login(api, role);
  const t = tokens[role];
  if (!t) blocked(`QA_${role}_EMAIL/PASSWORD not set`);
  return { api, h: auth(t!), token: t! };
}

export async function getJson(c: Ctx, p: string): Promise<{ status: number; body: any; data: any; text: string }> {
  const r = await c.api.get(p, { headers: c.h });
  const text = await r.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status(), body, data: body ? unwrap(body) : null, text };
}

export const list = async (c: Ctx, p: string): Promise<any[]> => itemsOf((await getJson(c, p)).data);

/** A client company (the test one when present). The admin online-orders template is per client (M2-04). */
export async function clientCompanyId(c: Ctx): Promise<string> {
  const pick = (rows: any[]) => rows.find((r) => r?.id)?.id as string | undefined;
  const id = pick(await list(c, 'companies?search=test')) ?? pick(await list(c, 'companies'));
  if (!id) blocked('no client company to build an import template for');
  return id!;
}

/** Recursively collect values of keys matching a pattern. */
export function collect(o: any, key: RegExp, out: any[] = [], depth = 0): any[] {
  if (!o || typeof o !== 'object' || depth > 8) return out;
  for (const [k, v] of Object.entries(o)) {
    if (key.test(k)) out.push(v);
    collect(v, key, out, depth + 1);
  }
  return out;
}

/** UI helpers (UI projects only). */
export const uiLoggedIn = (app: string) => {
  try { const j = JSON.parse(fs.readFileSync(`.auth/${app}.json`, 'utf8')); return (j.cookies?.length ?? 0) + (j.origins?.length ?? 0) > 0; } catch { return false; }
};
export function uiGuard(app: 'admin' | 'client') {
  const info = test.info();
  if (info.project.metadata.app !== app) test.skip(true, `runs in ${app} projects only`);
  if (!uiLoggedIn(app)) blocked('no UI login state (QA creds missing)');
}
export const isMobile = () => (test.info().project.name || '').endsWith('mobile');
export async function gotoStable(page: Page, route: string) {
  await page.goto(route, { waitUntil: 'networkidle' });
}

/**
 * One jest run for all backend unit suites the regression pack relies on (cold ts-jest ≈ 60–120 s),
 * cached on disk so retries / other workers do not repeat it. Set QA_SKIP_JEST=1 to mark those tests BLOCKED.
 */
export type JestSuite = { file: string; status: string; failed: string[]; passed: number };
let jestPromise: Promise<Map<string, JestSuite>> | null = null;
const CACHE = path.join(os.tmpdir(), 'qa-rg-jest-cache.json');
export const JEST_PATTERNS = [
  'shipping/bulk-shipping', 'shipping/shipping-error', 'shipping/quote-freshness', 'shipping/carrier-currency', 'shipping/currency-conversion',
  'shipping/provider-cod', 'shipping/fx-source', 'shipping/fx-custom-config', 'shipping/shipping-rate.util', 'shipping/carrier-status-matrix',
  'shipping/location-match', 'shipping/address-resolve', 'shipping/shipping-fee', 'shipping/carrier-cost',
  'providers/sena-express', 'providers/delivery-joud', 'providers/sila-sy', 'providers/babel-express',
  'oms/oms-instruction-sheet', 'oms/oms-waybill', 'oms/oms-batch-instruction', 'cod/cod-export', 'orders/putaway-destination',
  'client-portal/shared/client-order-lock', 'external-api/syria-address', 'client-portal/oms/client-oms-order-lock', 'shipping/carrier-native-tracking', 'shipping/shipping-lifecycle',
  'shipping/carrier-constraints', 'shipping/shipping-provider.registry', 'oms/oms-shipping-fee-adjustment', 'oms/oms-carrier-cost-adjustment', 'financial/account-currency', 'oms/oms-inventory-invariants',
];
export function jestSuites(): Promise<Map<string, JestSuite>> {
  if (process.env.QA_SKIP_JEST === '1') return Promise.reject(new Error('QA_SKIP_JEST=1'));
  jestPromise ??= (async () => {
    const fresh = () => { try { return Date.now() - fs.statSync(CACHE).mtimeMs < 30 * 60_000; } catch { return false; } };
    const lock = CACHE + '.lock';
    const deadline = Date.now() + 840_000;
    while (Date.now() < deadline) {
      if (fresh()) return parse(JSON.parse(fs.readFileSync(CACHE, 'utf8')));
      let mine = false;
      try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); mine = true; }
      catch { try { if (Date.now() - fs.statSync(lock).mtimeMs > 900_000) fs.rmSync(lock, { force: true }); } catch { /* raced */ } }
      if (mine) {
        try {
          const out = path.join(os.tmpdir(), `qa-rg-jest-${process.pid}.json`);
          await new Promise<void>((res) => execFile('npx', ['jest', '--runInBand', '--json', `--outputFile=${out}`, ...JEST_PATTERNS],
            { cwd: path.join(REPO, 'backend'), env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=4096' }, maxBuffer: 64 * 1024 * 1024, timeout: 800_000 }, () => res()));
          const j = JSON.parse(fs.readFileSync(out, 'utf8'));
          fs.writeFileSync(CACHE, JSON.stringify(j));
          return parse(j);
        } finally { fs.rmSync(lock, { force: true }); }
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
    throw new Error('timed out waiting for the shared jest run');
  })();
  return jestPromise;
}
function parse(j: any): Map<string, JestSuite> {
  const m = new Map<string, JestSuite>();
  for (const s of j.testResults ?? []) {
    const rel = String(s.name).replace(/^.*\/backend\/src\//, '');
    const asr = (s.assertionResults ?? []) as any[];
    m.set(rel, { file: rel, status: s.status, passed: asr.filter((a) => a.status === 'passed').length, failed: asr.filter((a) => a.status === 'failed').map((a) => a.fullName) });
  }
  return m;
}
/** Asserts every suite whose path contains one of the fragments exists and passed. Returns problems (empty = OK). */
export async function jestProblems(fragments: string[]): Promise<string[]> {
  let m: Map<string, JestSuite>;
  try { m = await jestSuites(); } catch (e) { blocked(`backend jest unavailable: ${(e as Error).message}`); }
  const problems: string[] = [];
  for (const f of fragments) {
    const hits = [...m!.values()].filter((s) => s.file.includes(f));
    if (!hits.length) problems.push(`no jest suite matched "${f}"`);
    for (const s of hits) if (s.status !== 'passed' || s.failed.length) problems.push(`${s.file}: ${s.failed.join(' | ') || s.status}`);
  }
  return problems;
}
