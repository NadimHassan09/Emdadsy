/**
 * Owner 2026-12-12: "any change in the system should show on every related page without a refresh".
 * Every query a page uses must be refreshed by a live update (ADMIN_MODULE_QUERY_KEYS), unless it is
 * listed in NOT_LIVE below with a reason. A new page with a new key fails here until it is mapped.
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { QK } from '../constants/query-keys';
import { queryClient } from '../lib/queryClient';
import { ADMIN_MODULE_QUERY_KEYS } from './module-query-map';
import { resolveAdminActiveModule } from './module-route-map';

/** Query roots that are deliberately not refreshed by live updates. */
const NOT_LIVE: Record<string, string> = {
  assistant: 'chat history of the AI assistant; only this user changes it',
  'shipping-bulk-preview': 'one-off preview inside the bulk shipping window',
  'shipping-bulk-job': 'polls its own job until it finishes',
  'oms-line-stock-preview': 'live preview while typing an order form',
  'oms-order-edit': 'D-151 open edit window: a refresh would wipe what is typed; a stale save is refused',
  'inbound-order-edit': 'D-151 open edit window (same)',
  'outbound-order-edit': 'D-151 open edit window (same)',
  integrations: 'Google Drive connection settings; changed only on that page',
};

const SRC = path.resolve(__dirname, '..');

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'vendor' ? [] : files(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.(spec|test)\./.test(e.name) ? [p] : [];
  });
}

/** First element of a query key expression: `['x', …]`, `[...QK.a.b, …]` or `QK.a.b(…)`. */
function rootOf(expr: string): string | null {
  const lit = expr.match(/^\[\s*'([^']+)'/);
  if (lit) return lit[1]!;
  const qk = expr.match(/^(?:\[\s*\.\.\.)?QK\.([\w.]+)/);
  if (!qk) return null;
  let v: unknown = QK;
  for (const part of qk[1]!.split('.')) v = (v as Record<string, unknown>)?.[part];
  if (typeof v === 'function') v = (v as (...a: unknown[]) => unknown)('', '', '');
  return Array.isArray(v) && typeof v[0] === 'string' ? v[0] : null;
}

function usedRoots(): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of files(SRC)) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/queryKey:\s*(\[[^\n]*|QK\.[\w.]+(?:\([^)]*\))?)/g)) {
      const root = rootOf(m[1]!);
      if (root && !out.has(root)) out.set(root, path.relative(SRC, f));
    }
  }
  return out;
}

describe('every page query is refreshed by live updates', () => {
  const liveRoots = new Set(
    Object.values(ADMIN_MODULE_QUERY_KEYS).flatMap((keys) => keys.map((k) => String((k as readonly unknown[])[0]))),
  );

  it('finds the page queries', () => {
    expect(usedRoots().size).toBeGreaterThan(40);
  });

  it('no query root is left out', () => {
    const missing = [...usedRoots()]
      .filter(([root]) => !liveRoots.has(root) && !(root in NOT_LIVE))
      .map(([root, file]) => `${root} (${file})`);
    expect(missing).toEqual([]);
  });

  it('the order page cards update live: cost history, COD, cancellations, waybill, outbound', () => {
    const oms = ADMIN_MODULE_QUERY_KEYS.oms.map((k) => JSON.stringify(k));
    for (const k of ['carrier-costs', 'cod-by-order', 'oms-cancellations', 'oms-waybill', 'outbound-order-detail']) {
      expect(oms).toContain(JSON.stringify([k]));
    }
  });

  it('finance pages have their own live module', () => {
    expect(resolveAdminActiveModule('/finance/settlements/abc')).toBe('finance');
    expect(ADMIN_MODULE_QUERY_KEYS.finance).toContainEqual(['finance']);
  });
});

describe('a page opened again shows fresh data', () => {
  it('refetches on open when the data was marked changed (owner 2026-12-12)', () => {
    expect(queryClient.getDefaultOptions().queries?.refetchOnMount).toBe(true);
  });
});
