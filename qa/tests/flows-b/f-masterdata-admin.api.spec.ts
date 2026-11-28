import { test, expect } from '@playwright/test';
import { note } from '../../lib/tags';
import { ctx, call, anon, why, blocked, itemsOf, num, QA, RUN, testCompanyId, cleaner, addr, ZERO, type Ctx } from './_h';

/**
 * Master data (E2E-MD-*), users (E2E-USR-*), admin (E2E-ADM-*). Everything created is QA-prefixed and removed/deactivated in
 * cleanup. Throw-away passwords are generated per run (never real credentials, never logged).
 */
const throwaway = () => `Qa!${Math.random().toString(36).slice(2)}A9`;
const mkUserEmail = (tag: string) => `qa-${tag}-${RUN}@example.test`;

test.describe('E2E master data', () => {
  let a: Ctx; let companyId: string; const clean = cleaner();
  test.beforeAll(async () => { a = await ctx('SUPERADMIN'); companyId = await testCompanyId(a); });
  test.afterAll(async () => { await clean.run(); });

  test('[E2E-MD-001] Product CRUD: create, edit, dimensions validation, lot tracking, archive; list/detail consistent @blocking @P0', async () => {
    note('S master data', 'created product is in list and detail with identical name/sku/dimensions; negative dimension rejected; edit persists; delete/archive removes it from the default list. Image upload is not automated here (media)', ['A-10']);
    const body = { companyId, name: `QA-Product-${RUN}`, sku: `QA-SKU-${RUN}`.toUpperCase(), uom: 'piece', lengthCm: 10, widthCm: 20, heightCm: 5, weightKg: 0.5, expiryTracking: false, minStockThreshold: 0 };
    const neg = await call(a, 'POST', 'products', { ...body, sku: `QA-NEG-${RUN}`, lengthCm: -1 });
    expect(neg.status, 'negative dimension').toBe(400);
    const c = await call(a, 'POST', 'products', body);
    expect(c.status, why(c)).toBeLessThan(300);
    const id = c.data.id;
    clean.add(async () => { await call(a, 'DELETE', `products/${id}`); });
    const d = (await call(a, 'GET', `products/${id}`)).data;
    expect(d.name).toBe(body.name); expect(num(d.lengthCm)).toBe(10); expect(num(d.heightCm)).toBe(5);
    const list = itemsOf((await call(a, 'GET', `products?companyId=${companyId}&search=${body.sku}&limit=20`)).data);
    expect(list.map((p) => p.id), 'created product in list').toContain(id);
    const dup = await call(a, 'POST', 'products', body);
    expect(dup.status, 'duplicate sku in the same company').toBeGreaterThanOrEqual(400);
    const up = await call(a, 'PATCH', `products/${id}`, { name: `QA-Product-${RUN}-edited`, expiryTracking: true });
    expect(up.status, why(up)).toBeLessThan(300);
    const d2 = (await call(a, 'GET', `products/${id}`)).data;
    expect(d2.name).toContain('edited'); expect(d2.expiryTracking ?? d2.trackingType).toBeTruthy();
    const del = await call(a, 'DELETE', `products/${id}`);
    expect(del.status, why(del)).toBeLessThan(300);
    const after = itemsOf((await call(a, 'GET', `products?companyId=${companyId}&search=${body.sku}&limit=20`)).data);
    expect(after.filter((p) => p.id === id && !/archiv|inactive|deleted/i.test(String(p.status))).length, 'archived product must leave the active list').toBe(0);
  });

  test('[E2E-MD-002] Client company CRUD + suspend + client user; suspended client cannot log in @blocking @P0', async () => {
    note('S master data', 'QA company created; QA client_admin logs in; after suspend login is refused; cleanup archives the company and deactivates the user', []);
    const pwd = throwaway();
    const co = await call(a, 'POST', 'companies', { name: `QA-Co-${RUN}`, contactEmail: mkUserEmail('co'), country: 'Syria', city: 'Aleppo', notes: QA });
    expect(co.status, why(co)).toBeLessThan(300);
    const cid = co.data.id;
    clean.add(async () => { await call(a, 'POST', `companies/${cid}/archive`, {}); });
    const up = await call(a, 'PATCH', `companies/${cid}`, { notes: `${QA} edited` });
    expect(up.status, why(up)).toBeLessThan(300);
    const email = mkUserEmail('cu');
    const u = await call(a, 'POST', 'users', { kind: 'client', email, fullName: `QA Client ${RUN}`, password: pwd, companyId: cid, clientRole: 'client_admin' });
    expect(u.status, why(u)).toBeLessThan(300);
    clean.add(async () => { await call(a, 'DELETE', `users/${u.data.id}`); });
    const ok = await anon('POST', 'client/auth/login', { email, password: pwd });
    expect(ok.body?.success, `new client user must log in: ${ok.status}`).toBe(true);
    const sus = await call(a, 'POST', `companies/${cid}/suspend`, { reason: QA });
    expect(sus.status, why(sus)).toBeLessThan(300);
    const refused = await anon('POST', 'client/auth/login', { email, password: pwd });
    expect(refused.body?.success === true && refused.status < 300 ? 'login allowed' : 'refused', 'suspended company login').toBe('refused');
  });

  test('[E2E-MD-003] Warehouse + locations hierarchy: parent/child, types, duplicate barcode refused @nonblocking @P1', async () => {
    note('S master data', 'view parent + internal child created; child shows parentId; invalid type 400; duplicate barcode refused', []);
    const w = await call(a, 'POST', 'warehouses', { name: `QA-WH-H-${RUN}`, city: 'Aleppo', country: 'Syria' });
    expect(w.status, why(w)).toBeLessThan(300);
    const wid = w.data.id;
    clean.add(async () => { await call(a, 'PATCH', `warehouses/${wid}/status`, { status: 'inactive', isActive: false }); });
    const parent = await call(a, 'POST', 'locations', { warehouseId: wid, name: `QA-Zone-${RUN}`, type: 'view' });
    expect(parent.status, why(parent)).toBeLessThan(300);
    clean.add(async () => { await call(a, 'DELETE', `locations/${parent.data.id}`); });
    const child = await call(a, 'POST', 'locations', { warehouseId: wid, parentId: parent.data.id, name: `QA-Bin-${RUN}`, type: 'internal', barcode: `QAH${RUN}`.toUpperCase() });
    expect(child.status, why(child)).toBeLessThan(300);
    clean.add(async () => { await call(a, 'DELETE', `locations/${child.data.id}`); });
    const d = (await call(a, 'GET', `locations/${child.data.id}`)).data;
    expect(d.parentId ?? d.parent?.id).toBe(parent.data.id);
    expect((await call(a, 'POST', 'locations', { warehouseId: wid, name: `QA-Bad-${RUN}`, type: 'spaceship' })).status).toBe(400);
    expect((await call(a, 'POST', 'locations', { warehouseId: wid, parentId: parent.data.id, name: `QA-Dup-${RUN}`, type: 'internal', barcode: `QAH${RUN}`.toUpperCase() })).status, 'duplicate barcode').toBeGreaterThanOrEqual(400);
  });

  test('[E2E-MD-004] Shipping fee groups: specific beats broad; groups scoped to the test company @blocking @P0', async () => {
    note('S A-09', 'a town-level group wins over a governorate-level group for the same destination (preview names the specific group); both are company-scoped to the test company and deactivated afterwards. "Uncovered warning" is recorded, not asserted', ['A-09']);
    const ad = addr('حلب');
    const mk = async (nameAr: string, locations: any[], rate: number) => {
      const body = { companyId, nameAr, nameEn: nameAr, areaCategory: 'custom', baseRate: rate, active: true, locations };
      let r = await call(a, 'POST', 'shipping/fee-rates/groups', body);
      // a location belongs to ONE group per company (even when the group is deactivated). Leftovers of earlier QA runs may hold it:
      // reassign only when every conflicting group is a QA- group; never steal a location from a real group.
      if (r.status === 400 && /already belong to another group/i.test(why(r)) && !/\((?!QA-)[^)]*\)/.test(String(why(r)).split('group:')[1] ?? '')) r = await call(a, 'POST', 'shipping/fee-rates/groups', { ...body, reassign: true });
      expect(r.status, `${nameAr}: ${why(r)}`).toBeLessThan(300);
      clean.add(async () => { await call(a, 'PATCH', `shipping/fee-rates/groups/${r.data.id}/active`, { active: false }); });
      return r.data;
    };
    const broad = await mk(`QA-Broad-${RUN}`, [{ level: 'governorate', governorate: ad.governorate }], 9);
    const specific = await mk(`QA-Specific-${RUN}`, [{ level: 'town', governorate: ad.governorate, cityRegion: ad.city, townNeighborhood: ad.neighborhood }], 3);
    const pv = await call(a, 'POST', 'shipping/fee-rates/preview', { scope: 'local', companyId, weightKg: 1, governorate: ad.governorate, cityRegion: ad.city, townNeighborhood: ad.neighborhood });
    expect(pv.status, why(pv)).toBeLessThan(300);
    const txt = JSON.stringify(pv.data);
    expect(txt, 'specific group must be the matched one').toContain(specific.id);
    expect(txt, 'broad group must not be selected for the specific town').not.toContain(`"groupId":"${broad.id}"`);
    const other = await call(a, 'POST', 'shipping/fee-rates/preview', { scope: 'local', companyId, weightKg: 1, governorate: ad.governorate, cityRegion: 'QA-no-such-city' });
    expect(other.status).toBeLessThan(500);
  });
});

test.describe('E2E users and roles', () => {
  let a: Ctx; const clean = cleaner();
  test.beforeAll(async () => { a = await ctx('SUPERADMIN'); });
  test.afterAll(async () => { await clean.run(); });

  test('[E2E-USR-001] Users per role: create viewer, login, read-only enforced, deactivate refuses login, worker profile @blocking @P0', async () => {
    note('S A-24 roles', 'QA viewer can log in and read but gets 403 on creating users; suspending the user refuses login; worker-profile endpoint answers for a worker user', ['A-24']);
    const pwd = throwaway(); const email = mkUserEmail('viewer');
    const u = await call(a, 'POST', 'users', { kind: 'system', email, fullName: `QA Viewer ${RUN}`, password: pwd, systemRole: 'viewer' });
    expect(u.status, why(u)).toBeLessThan(300);
    clean.add(async () => { await call(a, 'DELETE', `users/${u.data.id}`); });
    const lg = await anon('POST', 'auth/login', { email, password: pwd });
    expect(lg.body?.success, `viewer login: ${lg.status}`).toBe(true);
    const tok = lg.body.data.access_token;
    const v = { api: a.api, h: { Authorization: `Bearer ${tok}` }, role: 'SUPERADMIN' as const };
    expect((await call(v, 'GET', 'oms/orders?limit=1')).status, 'viewer can read').toBe(200);
    expect((await call(v, 'POST', 'users', { kind: 'system', email: mkUserEmail('x'), fullName: 'x', password: pwd, systemRole: 'viewer' })).status, 'viewer cannot create users').toBe(403);
    const sus = await call(a, 'POST', `users/${u.data.id}/suspend`, {});
    expect(sus.status, why(sus)).toBeLessThan(300);
    const again = await anon('POST', 'auth/login', { email, password: pwd });
    expect(again.body?.success === true, 'suspended user must not log in').toBe(false);
    const wk = await call(a, 'POST', 'users', { kind: 'system', email: mkUserEmail('worker'), fullName: `QA Worker ${RUN}`, password: pwd, systemRole: 'worker' });
    expect(wk.status, why(wk)).toBeLessThan(300);
    clean.add(async () => { await call(a, 'DELETE', `users/${wk.data.id}`); });
    expect((await call(a, 'GET', `users/${wk.data.id}/worker-profile`)).status).toBeLessThan(500);
  });

  test('[E2E-USR-002] Custom roles (O-11): create → assign → login → only allowed actions @nonblocking @P1', async () => {
    note('S A-06', 'role CRUD works; assigning the role to a user must be possible through the API (no DTO field customRoleId exists in create/update user ⇒ feature missing)', ['A-06']);
    const r = await call(a, 'POST', 'users/custom-roles', { name: `QA-Role-${RUN}`, description: QA, permissions: [{ module: 'oms', action: 'read', allowed: true }, { module: 'finance', action: 'read', allowed: false }] });
    expect(r.status, why(r)).toBeLessThan(300);
    clean.add(async () => { await call(a, 'DELETE', `users/custom-roles/${r.data.id}`); });
    expect(JSON.stringify((await call(a, 'GET', 'users/custom-roles')).data)).toContain(`QA-Role-${RUN}`);
    const pwd = throwaway();
    const u = await call(a, 'POST', 'users', { kind: 'system', email: mkUserEmail('crole'), fullName: `QA Custom ${RUN}`, password: pwd, systemRole: 'viewer' });
    expect(u.status, why(u)).toBeLessThan(300);
    clean.add(async () => { await call(a, 'DELETE', `users/${u.data.id}`); });
    const as = await call(a, 'PATCH', `users/${u.data.id}`, { customRoleId: r.data.id });
    if (as.status === 400 && /customRoleId|should not exist|property/i.test(as.text)) blocked('feature missing: no API field assigns a custom role to a user (customRoleId rejected by validation)');
    expect(as.status, why(as)).toBeLessThan(300);
    const lg = await anon('POST', 'auth/login', { email: mkUserEmail('crole'), password: pwd });
    expect(lg.body?.success).toBe(true);
    const cu = { api: a.api, h: { Authorization: `Bearer ${lg.body.data.access_token}` }, role: 'SUPERADMIN' as const };
    expect((await call(cu, 'GET', 'oms/orders?limit=1')).status, 'allowed action').toBe(200);
    expect((await call(cu, 'GET', 'finance/transactions?limit=1')).status, 'denied action').toBe(403);
  });
});

test.describe('E2E admin', () => {
  let a: Ctx; const clean = cleaner();
  test.beforeAll(async () => { a = await ctx('SUPERADMIN'); });
  test.afterAll(async () => { await clean.run(); });

  test('[E2E-ADM-001] Audit logs capture create and update with before/after @blocking @P0', async () => {
    note('S audit', 'creating then editing a QA product yields ≥ 2 audit rows mentioning its id; rows carry before/after style detail', []);
    const companyId = await testCompanyId(a);
    const c = await call(a, 'POST', 'products', { companyId, name: `QA-Audit-${RUN}`, sku: `QA-AUD-${RUN}`.toUpperCase(), uom: 'piece' });
    expect(c.status, why(c)).toBeLessThan(300);
    const id = c.data.id; clean.add(async () => { await call(a, 'DELETE', `products/${id}`); });
    await call(a, 'PATCH', `products/${id}`, { name: `QA-Audit-${RUN}-b` });
    await new Promise((r) => setTimeout(r, 1500));
    const rows = itemsOf((await call(a, 'GET', `audit-logs?limit=100&entityId=${id}`)).data);
    const mine = rows.filter((r) => JSON.stringify(r).includes(id));
    expect(mine.length, 'audit rows for the product').toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(mine), 'before/after detail').toMatch(/before|after|old|new|changes|diff/i);
  });

  test('[E2E-ADM-002] Notifications: list, mark read changes unread count; badge source consistent @nonblocking @P1', async () => {
    note('S notifications', 'marking one unread notification read lowers the unread count by exactly 1; realtime push is checked elsewhere (X-005)', []);
    const l = await call(a, 'GET', 'notifications?limit=50');
    expect(l.status, why(l)).toBe(200);
    const items = itemsOf(l.data);
    const unread = items.find((n) => n.isRead === false || n.readAt === null || n.read === false);
    if (!unread) blocked('no unread admin notification to mark');
    const cnt = (d: any) => num(d?.unreadCount ?? d?.unread ?? d?.meta?.unread ?? items.filter((n) => n.isRead === false || n.readAt === null).length);
    const before = cnt(l.data);
    const m = await call(a, 'PATCH', `notifications/${unread.id}/read`, {});
    expect(m.status, why(m)).toBeLessThan(300);
    const after = (await call(a, 'GET', 'notifications?limit=50')).data;
    if (l.data?.unreadCount != null || l.data?.unread != null) expect(cnt(after)).toBe(before - 1);
    const again = itemsOf(after).find((n) => n.id === unread.id);
    expect(again?.isRead ?? (again?.readAt != null)).toBeTruthy();
  });

  test('[E2E-ADM-003] Backups: list, health, schedules, retention preview, storage policy; restore refused without auth (never executed) @nonblocking @P1', async () => {
    note('S backups', 'read endpoints answer; download needs a token (anonymous download of a ghost id is refused); restore/factory-reset are NEVER executed — only the anonymous restore guard is probed with an unknown id. Creating a backup is skipped (heavy; set QA_ALLOW_BACKUP_CREATE=1 to enable)', []);
    for (const p of ['backups?limit=5', 'backups/health', 'backups/schedules', 'backups/retention/preview', 'backups/storage-policy', 'backups/manual-cooldown']) {
      const r = await call(a, 'GET', p); expect(r.status, `${p}: ${why(r)}`).toBeLessThan(500);
    }
    expect((await anon('GET', `backups/${ZERO}/download`)).status, 'anonymous download').toBeGreaterThanOrEqual(401);
    expect([401, 403], 'anonymous restore').toContain((await anon('POST', `backups/${ZERO}/restore`, {})).status);
    if (process.env.QA_ALLOW_BACKUP_CREATE === '1') {
      const c = await call(a, 'POST', 'backups', { note: QA });
      expect(c.status, why(c)).toBeLessThan(300);
    }
  });

  test('[E2E-ADM-004] Forms: public submit → admin list → delete @blocking @P1', async () => {
    note('S forms', 'anonymous POST /forms/submit creates a lead visible to admin; admin deletes it; invalid email rejected', []);
    const types = await call(a, 'GET', 'forms/activity-types');
    const t = itemsOf(types.data)[0] ?? (Array.isArray(types.data) ? types.data[0] : undefined);
    const activityType = typeof t === 'string' ? t : t?.value ?? t?.key ?? t?.id ?? 'other';
    const bad = await anon('POST', 'forms/submit', { fullName: `QA ${RUN}`, phone: '+963999000111', email: 'not-an-email', activityType });
    expect(bad.status, 'invalid email').toBe(400);
    const s = await anon('POST', 'forms/submit', { fullName: `QA-Lead-${RUN}`, phone: '+963999000111', email: mkUserEmail('lead'), activityType, message: QA });
    expect(s.status, why(s)).toBeLessThan(300);
    const rows = itemsOf((await call(a, 'GET', 'forms?limit=50&search=QA-Lead')).data);
    const mine = rows.find((r) => String(r.fullName ?? r.full_name).includes(`QA-Lead-${RUN}`));
    expect(mine, 'submitted lead visible in admin list').toBeTruthy();
    const del = await call(a, 'DELETE', `forms/${mine.id}`);
    expect(del.status, why(del)).toBeLessThan(300);
    expect(itemsOf((await call(a, 'GET', 'forms?limit=50&search=QA-Lead')).data).some((r) => r.id === mine.id)).toBe(false);
  });

  test('[E2E-ADM-005] Contracts: GRN, DN, Final contract documents are PDFs @nonblocking @P1', async () => {
    note('S documents', 'for each document type present, GET /documents/:id/file is a PDF; EN/AR layout comparison needs generation per language (not automated)', []);
    const cat = await call(a, 'GET', 'documents/catalog');
    expect(cat.status, why(cat)).toBe(200);
    const list = itemsOf((await call(a, 'GET', 'documents?limit=100')).data);
    const byType = new Map<string, any>();
    for (const d of list) { const t = String(d.type ?? d.documentType ?? d.kind ?? ''); if (/grn|dn|delivery|final|contract/i.test(t) && !byType.has(t)) byType.set(t, d); }
    if (!byType.size) blocked('no generated GRN/DN/final-contract document exists on staging');
    for (const [t, d] of byType) {
      const f = await call(a, 'GET', `documents/${d.id}/file`);
      expect(f.status, `${t}: ${why(f)}`).toBe(200);
      expect(f.buf.subarray(0, 4).toString(), `${t} is a PDF`).toBe('%PDF');
    }
    const fc = await call(a, 'GET', 'final-contracts?limit=5');
    expect(fc.status).toBe(200);
  });
});
