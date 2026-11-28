import { test } from '@playwright/test';

/**
 * Test-title convention (parsed by the reporter and by --grep):
 *   "[SAN-API-001] title @blocking @P0"
 * @blocking = release gate: any failure blocks the release.  @nonblocking = recorded, does not block.
 * Annotate every test with its oracle + assumption ids so the report can say WHY it passed/failed.
 */
export function note(oracle: string, expected: string, assumptions: string[] = []) {
  const info = test.info();
  info.annotations.push({ type: 'oracle', description: oracle });
  info.annotations.push({ type: 'expected', description: expected });
  for (const a of assumptions) info.annotations.push({ type: 'assumption', description: a });
}

/** Mark BLOCKED(reason) — shown distinctly in the report, never counted as pass. */
export function blocked(reason: string): never {
  test.info().annotations.push({ type: 'blocked', description: reason });
  test.skip(true, `BLOCKED(${reason})`);
  throw new Error('unreachable');
}
