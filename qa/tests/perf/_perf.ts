import type { APIRequestContext } from '@playwright/test';
import { auth } from '../../lib/api';

export type Sample = { ms: number[]; status: number[]; throttled: number; bytes: number };
export const pct = (a: number[], p: number) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Bounded, sequential, read-only GET sampler (hard cap 30 calls). A 429 is not counted as latency: we back off and report it. */
export async function sampleGet(api: APIRequestContext, path: string, token: string, n = 12, headers: Record<string, string> = {}): Promise<Sample> {
  const cap = Math.min(n, 30);
  const out: Sample = { ms: [], status: [], throttled: 0, bytes: 0 };
  for (let i = 0; i < cap; i++) {
    const t0 = Date.now();
    const res = await api.get(path.replace(/^\//, ''), { headers: { ...auth(token), ...headers }, timeout: 40_000 });
    const dt = Date.now() - t0;
    if (res.status() === 429) { out.throttled++; await sleep(6000); continue; }
    out.ms.push(dt); out.status.push(res.status());
    out.bytes += (await res.body().catch(() => Buffer.alloc(0))).length;
    await sleep(500); // stay far below the global 120 req/min/IP throttle
  }
  return out;
}
export const errRate = (s: Sample) => (s.status.length ? s.status.filter((c) => c >= 500).length / s.status.length : 1);
export const fmt = (s: Sample) => `n=${s.ms.length} p50=${pct(s.ms, 50)}ms p95=${pct(s.ms, 95)}ms 429s=${s.throttled}`;
