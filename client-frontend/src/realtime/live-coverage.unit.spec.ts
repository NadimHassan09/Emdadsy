/**
 * Owner 2026-12-12: "any change in the system should show on every related page without a refresh".
 * Every query a client page uses must be refreshed by a live update (CLIENT_MODULE_QUERY_KEYS),
 * unless NOT_LIVE lists it with a reason. A new page with a new key fails here until it is mapped.
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { CLIENT_MODULE_QUERY_KEYS } from './module-query-map';
import { resolveClientActiveModule } from './module-route-map';

const NOT_LIVE: Record<string, string> = {
  'client-apis': 'API keys; only changed on that page by this user',
  'client/order-currency': 'switched once by EMDAD; the order form asks again whenever it is shown and when the server refuses',
  'client-webhooks': 'webhook settings; only changed on that page by this user',
  'client-webhook-deliveries': 'delivery log; has its own refresh button',
};

const SRC = path.resolve(__dirname, '..');

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.(spec|test)\./.test(e.name) ? [p] : [];
  });
}

/** `['client', 'x', …]` -> 'client/x'; `['x', …]` -> 'x'. */
function rootOf(key: readonly unknown[]): string {
  return key[0] === 'client' && typeof key[1] === 'string' ? `client/${key[1]}` : String(key[0]);
}

function usedRoots(): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of files(SRC)) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/queryKey:\s*\[\s*'([^']+)'(?:\s*,\s*([^,\]\n]+))?/g)) {
      // The second part may be chosen at run time (`cond ? 'oms-returns' : 'returns'`): check each option.
      const seconds = m[1] === 'client' ? [...(m[2] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1]!) : [];
      const roots = seconds.length ? seconds.map((x) => rootOf(['client', x])) : [rootOf([m[1]])];
      for (const root of roots) if (!out.has(root)) out.set(root, path.relative(SRC, f));
    }
  }
  return out;
}

describe('every client page query is refreshed by live updates', () => {
  const live = new Set(Object.values(CLIENT_MODULE_QUERY_KEYS).flatMap((keys) => keys.map((k) => rootOf(k as readonly unknown[]))));

  it('finds the page queries', () => {
    expect(usedRoots().size).toBeGreaterThan(10);
  });

  it('no query root is left out', () => {
    const missing = [...usedRoots()].filter(([r]) => !live.has(r) && !(r in NOT_LIVE)).map(([r, f]) => `${r} (${f})`);
    expect(missing).toEqual([]);
  });

  it('finances and settlements pages have their own live module', () => {
    expect(resolveClientActiveModule('/settlements/abc')).toBe('finance');
    expect(resolveClientActiveModule('/finances')).toBe('finance');
    expect(CLIENT_MODULE_QUERY_KEYS.finance).toContainEqual(['client', 'finances']);
  });
  it('owner 2026-12-12: data is fresh for a short time, so a click into the window does not load the page twice', async () => {
    const { queryClient } = await import('../lib/queryClient');
    const q = queryClient.getDefaultOptions().queries!;
    expect(q.staleTime).toBeGreaterThan(0);
    expect(q.staleTime).toBeLessThanOrEqual(30_000);
    expect(q.refetchOnMount).not.toBe(false);
  });
});
