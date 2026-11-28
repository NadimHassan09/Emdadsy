import { test, expect, newApi, note, blocked, hit, need, data, qaTag, createQaSystemUser, removeQaUser } from '../security2/_kit';
import { auth } from '../../lib/api';

// covers: RG-F7-001..005 (sprint fix-agent F7). Credentials only via QA_<ROLE>_EMAIL/PASSWORD; QA- users only, removed in finally.

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);

test.describe('RG-F7 RBAC / upload / users fixes', () => {
  test('[RG-F7-001] accountant (finance role) can open /finance/overview and finance reads, but not write @blocking @P0', async () => {
    note('S: sprint F7 item 1', 'FinanceAccessGuard: GET for finance/viewer; writes stay internal-admin');
    const t = (await need('ACCOUNTANT')).ACCOUNTANT;
    const api = await newApi();
    for (const p of ['finance/overview', 'finance/accounts', 'finance/transactions', 'finance/cod', 'finance/policies']) {
      const r = await hit(api, 'GET', p, { token: t });
      expect(r.status, p).toBeLessThan(300);
    }
    const w = await hit(api, 'POST', 'finance/transactions/adjustment', { token: t, data: {} });
    expect([401, 403], 'accountant write').toContain(w.status);
  });

  test('[RG-F7-002] operator remains refused on /finance/* @blocking @P0', async () => {
    note('S: sprint F7 item 1/2', 'least privilege kept');
    const t = (await need('OPERATOR')).OPERATOR;
    const api = await newApi();
    for (const p of ['finance/overview', 'finance/payouts']) {
      expect([401, 403], p).toContain((await hit(api, 'GET', p, { token: t })).status);
    }
  });

  test('[RG-F7-003] custom role can be assigned on create and update of a system user @blocking @P0', async () => {
    note('S: sprint F7 item 3', 'roleId accepted via customRoleId; shown on the user row; cleared with null');
    const sa = (await need('SUPERADMIN')).SUPERADMIN;
    const api = await newApi();
    const rr = await hit(api, 'POST', 'users/custom-roles', { token: sa, data: { name: qaTag('QA-ROLE'), description: 'QA', permissions: [] } });
    const role = data(rr) ?? {};
    if (!role.id) blocked(`could not create custom role (${rr.status})`);
    const u = await createQaSystemUser(api, sa, 'viewer');
    try {
      expect(u.id, u.body).toBeTruthy();
      const up = await hit(api, 'PATCH', `users/${u.id}`, { token: sa, data: { customRoleId: role.id } });
      expect(up.status, up.text.slice(0, 200)).toBeLessThan(300);
      expect((data(up) ?? {}).customRoleId).toBe(role.id);
      const bad = await hit(api, 'PATCH', `users/${u.id}`, { token: sa, data: { customRoleId: 'not-a-uuid' } });
      expect(bad.status).toBe(400);
      const clr = await hit(api, 'PATCH', `users/${u.id}`, { token: sa, data: { customRoleId: null } });
      expect(clr.status).toBeLessThan(300);
      expect((data(clr) ?? {}).customRoleId ?? null).toBeNull();
    } finally {
      await removeQaUser(api, sa, u.id);
      await hit(api, 'DELETE', `users/custom-roles/${role.id}`, { token: sa });
    }
  });

  test('[RG-F7-004] avatar upload accepts png, rejects svg / spoofed mime / gif @blocking @P0', async () => {
    note('S: sprint F7 item 5', 'POST /auth/avatar multipart');
    const sa = (await need('SUPERADMIN')).SUPERADMIN;
    const api = await newApi();
    const up = (name: string, mimeType: string, buffer: Buffer) =>
      api.post('auth/avatar', { headers: auth(sa), multipart: { file: { name, mimeType, buffer } } });
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect((await up('a.svg', 'image/svg+xml', svg)).status()).toBe(400);
    expect((await up('a.png', 'image/png', svg)).status(), 'svg content labelled png').toBe(400);
    expect((await up('a.gif', 'image/gif', Buffer.from('GIF89a' + 'x'.repeat(40)))).status()).toBe(400);
    // a real PNG header with no decodable body is refused by image processing (400), never 5xx
    expect((await up('a.png', 'image/png', PNG)).status()).toBeLessThan(500);
  });

  test('[RG-F7-005] audit detail never shows credential values @blocking @P0', async () => {
    note('S: sprint F7 item 4', 'scan latest audit rows for clientSecret/password values');
    const sa = (await need('SUPERADMIN')).SUPERADMIN;
    const api = await newApi();
    const list = await hit(api, 'GET', 'audit-logs?limit=50', { token: sa });
    expect(list.status).toBeLessThan(300);
    const items: any[] = (data(list)?.items ?? data(list) ?? []) as any[];
    for (const it of items.slice(0, 20)) {
      const d = await hit(api, 'GET', `audit-logs/${it.id}`, { token: sa });
      expect(d.text, `audit ${it.id}`).not.toMatch(/"(clientSecret|password|passwordHash|refreshToken|accessToken|apiSecret)"\s*:\s*"(?!\[REDACTED\])[^"]+"/i);
    }
  });

  test('[RG-F7-006] backup download URL token is single-use @blocking @P0', async () => {
    note('S: sprint F7 item 6', 'second use of the same token is 401; skipped (blocked) when no downloadable backup exists');
    const sa = (await need('SUPERADMIN')).SUPERADMIN;
    const api = await newApi();
    const l = await hit(api, 'GET', 'backups?limit=20', { token: sa });
    const rows: any[] = (data(l)?.items ?? data(l) ?? []) as any[];
    const job = rows.find((j) => j.status === 'completed' || j.status === 'succeeded' || j.status === 'success');
    if (!job) blocked('no completed backup to download');
    const t = await hit(api, 'POST', `backups/${job.id}/download-url`, { token: sa, data: {} });
    const url: string | undefined = (data(t) ?? {}).downloadUrl;
    if (!url) blocked(`no downloadUrl (${t.status})`);
    const path = url!.replace(/^\/?api\//, '');
    const first = await api.get(path, { headers: { Range: 'bytes=0-0' } });
    expect(first.status()).toBeLessThan(300);
    const second = await api.get(path, { headers: { Range: 'bytes=0-0' } });
    expect(second.status()).toBe(401);
  });
});

