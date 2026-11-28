import { test, expect } from '@playwright/test';
import { newApi } from '../../lib/api';
import { API_URL, creds } from '../../lib/env';
import { note, blocked } from '../../lib/tags';
import { as, list, noFixture } from './_helpers';

/** 03 §2.5 Auth & users. Credentials only from QA_<ROLE>_* env vars. */
test.describe('IT-AUT auth & users', () => {
  test('[IT-AUT-001] login/refresh cookies: HttpOnly, SameSite, Secure (https), rotation @blocking @P0', async () => {
    note('S: security 09', 'refresh cookie HttpOnly + SameSite; Secure on https; refresh issues a different cookie value (rotation); access token never in a cookie', ['A-COOKIE']);
    const c = creds('SUPERADMIN');
    if (!c) blocked('QA_SUPERADMIN_EMAIL/PASSWORD not set');
    const api = await newApi();
    const res = await api.post('auth/login', { data: { email: c!.email, password: c!.password } });
    expect(res.status()).toBeLessThan(300);
    const sc = res.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value);
    expect(sc.length, 'no Set-Cookie on login: refresh token delivery mechanism?').toBeGreaterThan(0);
    for (const ck of sc) {
      expect(ck, 'HttpOnly').toMatch(/HttpOnly/i);
      expect(ck, 'SameSite').toMatch(/SameSite=/i);
      if (API_URL.startsWith('https')) expect(ck, 'Secure').toMatch(/;\s*Secure/i);
    }
    const r1 = await api.post('auth/refresh');
    if (r1.status() === 200) {
      const sc2 = r1.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value.split(';')[0]);
      expect(sc2.length, 'refresh did not rotate the cookie').toBeGreaterThan(0);
      expect(sc2.every((v) => !sc.map((s) => s.split(';')[0]).includes(v)), 'refresh cookie value not rotated').toBe(true);
    }
    noFixture('revoke-on-password-change needs a disposable QA user');
  });
  test('[IT-AUT-002] forgot/reset password with real SMTP: mail within 60 s, code single-use/expiry @nonblocking @P1', async () => {
    note('S: 03 §2.5', 'mail arrives ≤60 s; reset code works once and expires', ['A-MAILBOX']);
    blocked('needs access to a staging mailbox (QA_MAILBOX_*) — not available to the suite');
  });
  test('[IT-AUT-003] suspended/inactive/deleted user: next request refused although access token still unexpired @blocking @P0', async () => {
    note('S: token versioning', '401/403 on the very next call after suspension', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('disposable QA user to suspend and re-activate');
  });
  test('[IT-AUT-004] login throttling: repeated bad logins → 429 (per IP/account), valid user not locked out @nonblocking @P1', async () => {
    note('S: 03 §2.5', 'after N wrong passwords for a non-existent QA address a 429 appears with Retry-After; never 5xx', ['A-THROTTLE']);
    if (process.env.QA_ALLOW_THROTTLE_TEST !== '1') blocked('set QA_ALLOW_THROTTLE_TEST=1: this test trips the shared per-IP login throttle and would slow other tests');
    const api = await newApi();
    const email = `qa-nobody-${Date.now()}@example.invalid`;
    const codes: number[] = [];
    for (let i = 0; i < 15; i++) codes.push((await api.post('auth/login', { data: { email, password: 'wrong-password-QA' } })).status());
    expect(codes.some((c) => c >= 500), `5xx in ${codes}`).toBe(false);
    expect(codes, 'no 429 after 15 bad logins').toContain(429);
  });
  test('[IT-AUT-005] custom roles: create → assign → every protected endpoint decision matches the permission set @blocking @P1', async () => {
    note('S: RBAC 09', 'for each endpoint allowed iff permission present', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('custom role + QA user creation (mutation) and RBAC matrix per endpoint');
  });
  test('[IT-AUT-006] client API keys: list never returns secret/hash; regenerate invalidates old; revoke; used on /v1/* @blocking @P0', async () => {
    note('S: security 09', 'GET /client/apis items carry no full key/secret/hash', ['A-SECRETS']);
    const c = await as('CLIENTADMIN');
    const keys = await list(c.api, c.h, 'client/apis');
    const leaks = keys.flatMap((k) => Object.entries(k).filter(([n, v]) => /secret|hash|^key$|apiKey|token/i.test(n) && typeof v === 'string' && v.length > 24).map(([n]) => n));
    expect(leaks, 'secret-bearing fields in key list').toEqual([]);
    noFixture('create/regenerate/revoke cycle and /v1 call with the key (mutation) — only the list leak scan is checked');
  });
  test('[IT-AUT-007] Google OAuth callback state/nonce incl. suspended account refusal (run only when owner re-enables) @nonblocking @P3', async () => {
    note('S: 03 §2.5', 'invalid state rejected; suspended account refused', ['A-GOOGLE-HIDDEN']);
    blocked('feature hidden by owner decision (Google OAuth UI disabled); enable then run');
  });
});
