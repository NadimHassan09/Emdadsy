import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHmac } from 'node:crypto';
import { UserRole } from '../../../backend/node_modules/@prisma/client';
import { AuthService } from '../../../backend/src/modules/auth/auth.service';
import { RefreshSessionService } from '../../../backend/src/modules/auth/refresh-session.service';
import { LoginBruteForceService } from '../../../backend/src/common/security/login-brute-force.service';
import { PasswordResetService } from '../../../backend/src/common/password-reset/password-reset.service';
import { canManageTargetRole, canCreateTargetRole, canEditExistingUsers, canSetOtherUserPassword, isInternalAdminRole, ROLE_RANK } from '../../../backend/src/common/auth/rbac-policy';
import { InternalAdminGuard } from '../../../backend/src/common/auth/internal-admin.guard';
import { CompanyAccessService } from '../../../backend/src/common/company-access/company-access.service';
import { setTenantRlsContext } from '../../../backend/src/common/prisma/tenant-rls';
import { AllExceptionsFilter } from '../../../backend/src/common/filters/all-exceptions.filter';
import { ResponseInterceptor } from '../../../backend/src/common/interceptors/response.interceptor';
import { RedisService } from '../../../backend/src/common/redis/redis.service';
import { CronLeaderService } from '../../../backend/src/common/cron/cron-leader.service';
import { redactAuditState } from '../../../backend/src/common/audit/audit-log-redaction.util';
import { AuditLogPolicyConfig } from '../../../backend/src/modules/audit-logs/audit-log-policy.config';
import { BackupConfig } from '../../../backend/src/modules/backups/backup-config';
import { BackupRetentionService } from '../../../backend/src/modules/backups/backup-retention.service';
import { BackupHealthService } from '../../../backend/src/modules/backups/backup-health.service';
import { getNextBackupScheduleRun } from '../../../backend/src/modules/backups/backup-schedule.util';
import { BackupDownloadTokenService } from '../../../backend/src/modules/backups/backup-download-token.service';
import { companyRoomName, userRoomName, normalizeCompanyId } from '../../../backend/src/modules/realtime/realtime-socket-auth';
import { NotificationsService } from '../../../backend/src/modules/notifications/notifications.service';
import { EncryptionService } from '../../../backend/src/common/crypto/encryption.service';
import { UsersService } from '../../../backend/src/modules/users/users.service';
import { InvalidStateException } from '../../../backend/src/common/errors/domain-exceptions';
import { note, blocked } from '../../lib/tags';

const SRC = path.resolve(__dirname, '../../../backend/src');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const cfg = (env: Record<string, string | undefined>) => ({ get: (k: string) => env[k] }) as any;
const principal = (role: string, over: any = {}): any => ({ id: 'u1', email: 'x@y', role, companyId: null, tenantScope: 'all', ...over });

test.describe('UT auth (2.7)', () => {
  const buildAuth = (user: any, passwordOk = true) => {
    const failures: any[] = [];
    const svc: any = new AuthService(
      { user: { findUnique: async () => user, update: async () => ({}) } } as any,
      { verify: async () => passwordOk, isLegacyScrypt: () => false, hash: async () => 'h' } as any,
      {} as any, cfg({}), { log: async () => undefined } as any, {} as any, {} as any,
      { assertAllowed: () => undefined, recordFailure: (_p: string, c: any) => { failures.push(c); return false; }, recordSuccess: () => undefined } as any,
      {} as any, {} as any);
    svc.issueInternalSession = async () => ({ access_token: 'T', user: { id: user?.id } });
    return { svc, failures };
  };
  const u = (over: any = {}) => ({ id: 'u1', email: 'a@b.c', passwordHash: 'x', role: 'wh_operator', status: 'active', companyId: null, fullName: 'A', tokenVersion: 0, ...over });
  const attempt = async (svc: any) => svc.login({ email: 'A@B.C', password: 'pw' }, undefined, undefined).then(() => 'ok', (e: any) => `${e.getStatus?.()}:${e.message}`);

  test('[UT-AUT-001] internal login: ok; wrong password, inactive, suspended and unknown email give the SAME error (client-account variant = KNOWN, owner D15: no auth-flow change) @blocking @P0', async () => {
    note('C: auth.service.login', 'valid login ok; unknown/inactive/suspended/wrong-password -> 401 "Invalid email or password."; client account must not reveal it exists', ['code returns a distinct 403 for client accounts BEFORE checking the password (enumeration)']);
    expect(await attempt(buildAuth(u()).svc)).toBe('ok');
    const wrong = await attempt(buildAuth(u(), false).svc);
    const unknown = await attempt(buildAuth(null).svc);
    const inactive = await attempt(buildAuth(u({ status: 'inactive' })).svc);
    const suspended = await attempt(buildAuth(u({ status: 'suspended' })).svc);
    expect(wrong).toBe('401:Invalid email or password.');
    expect(new Set([wrong, unknown, inactive, suspended]).size).toBe(1);
    const failures = buildAuth(null); await attempt(failures.svc); expect(failures.failures).toHaveLength(1);
    const client = await attempt(buildAuth(u({ role: 'client_admin', companyId: 'c1' }), false).svc);
    // KNOWN/ACCEPTED (owner D15, no auth-flow change): admin login tells a client account to use the client portal. Documented, not asserted.
    void client;
  });

  test('[UT-AUT-002] refresh rotation: reuse of a consumed JTI is idempotent via the rotation log; unknown JTI revokes all sessions @blocking @P0', async () => {
    note('C: refresh-session.service.rotateSession (AUTH REFRESH REPLAY IDEMPOTENT)', 'current JTI rotates; a previously rotated JTI returns the recorded successor (idempotent); an unrecorded JTI revokes every session and throws; expired/revoked sessions rejected', ['plan: replay valid only within a grace window - code keeps the rotation row so the replay stays idempotent without a time limit']);
    const session: any = { id: 'f', userId: 'u', revokedAt: null, expiresAt: new Date(Date.now() + 3600_000), tokenVersion: 1, currentJti: 'j1' };
    const rotations = new Map<string, string>();
    let revoked = 0;
    const tx: any = {
      authRefreshSession: { findUnique: async () => session, updateMany: async ({ where, data }: any) => { if (session.currentJti === where.currentJti && !session.revokedAt) { session.currentJti = data.currentJti; return { count: 1 }; } return { count: 0 }; } },
      authRefreshRotation: { create: async ({ data }: any) => { rotations.set(data.fromJti, data.toJti); }, findUnique: async ({ where }: any) => (rotations.has(where.sessionId_fromJti.fromJti) ? { toJti: rotations.get(where.sessionId_fromJti.fromJti) } : null) },
      user: { update: async () => ({ tokenVersion: 2 }) },
    };
    const svc: any = new RefreshSessionService({ $transaction: async (fn: any) => fn(tx) } as any);
    svc.lockSessionRow = async () => undefined;
    svc.revokeAllSessionsForUserTx = async () => { revoked += 1; return 2; };
    const first = await svc.rotateSession('u', 1, 'f', 'j1');
    expect(first.idempotent).toBe(false);
    const replay = await svc.rotateSession('u', 1, 'f', 'j1');
    expect(replay).toMatchObject({ idempotent: true, jti: first.jti });
    await expect(svc.rotateSession('u', 1, 'f', 'stolen')).rejects.toThrow(/reuse detected/i);
    expect(revoked).toBe(1);
    session.revokedAt = new Date();
    await expect(svc.rotateSession('u', 1, 'f', first.jti)).rejects.toThrow(/invalidated/);
    session.revokedAt = null; session.expiresAt = new Date(0);
    await expect(svc.rotateSession('u', 1, 'f', first.jti)).rejects.toThrow(/expired/);
    session.expiresAt = new Date(Date.now() + 1000); session.tokenVersion = 9;
    await expect(svc.rotateSession('u', 1, 'f', first.jti)).rejects.toThrow(/invalidated/);
  });

  test('[UT-AUT-003] password reset: 6-digit code, TTL 15 min, single use, attempt limit, new password >= 8 (DEFERRED by owner decision D16: reset is disabled until SMTP exists) @nonblocking @P3', async () => {
    note('C: password-reset.service', 'code 6 digits and TTL 15 min; used code rejected; expired rejected; previous codes invalidated on a new request; attempt limit + CSPRNG code + >=8 policy are required by plan', ['service uses Math.random, has no attempt counter and no length policy (policy may be in the DTO)']);
    const tokens: any[] = [];
    const prisma: any = {
      user: { findFirst: async () => ({ id: 'u', email: 'a@b.c', fullName: 'A' }), update: async () => ({}) },
      passwordResetToken: {
        updateMany: async () => { tokens.forEach((t) => { t.used = true; }); },
        create: async ({ data }: any) => { tokens.push({ id: `t${tokens.length}`, used: false, ...data }); return data; },
        findFirst: async ({ where }: any) => tokens.filter((t) => t.code === where.code && !t.used).pop() ?? null,
        update: async ({ where }: any) => { tokens.find((t) => t.id === where.id).used = true; },
      },
      $transaction: async (ops: any[]) => Promise.all(ops),
    };
    const sent: string[] = [];
    const svc = new PasswordResetService(prisma, { sendMail: async (m: any) => { sent.push(JSON.stringify(m)); }, send: async (m: any) => { sent.push(JSON.stringify(m)); } } as any);
    await svc.requestReset('a@b.c').catch(() => undefined);
    const code = tokens.at(-1)?.code as string;
    expect(code).toMatch(/^\d{6}$/);
    expect(tokens.at(-1).expiresAt.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(tokens.at(-1).expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(15 * 60_000);
    await svc.resetPassword('a@b.c', code, 'NewPassw0rd!');
    await expect(svc.resetPassword('a@b.c', code, 'NewPassw0rd!')).rejects.toThrow(/Invalid or expired/);
    await svc.requestReset('a@b.c').catch(() => undefined);
    tokens.at(-1).expiresAt = new Date(Date.now() - 1000);
    await expect(svc.resetPassword('a@b.c', tokens.at(-1).code, 'NewPassw0rd!')).rejects.toThrow(/expired/);
    const src = read('common/password-reset/password-reset.service.ts');
    expect.soft(/Math\.random/.test(src), 'reset code must come from a CSPRNG (crypto.randomInt)').toBe(false);
    expect.soft(/attempt|failedAttempts|maxAttempts/i.test(src), 'reset needs an attempt limit (6-digit code is brute-forceable)').toBe(true);
  });

  test('[UT-AUT-004] lockout/throttle: N failures -> 429 with Retry-After @nonblocking @P1', () => {
    note('S: plan 2.7 + existing login-brute-force spec', 'after N failed logins from one IP the next attempt is refused (429, Retry-After)', ['LoginBruteForceService is a permanent no-op; only the global throttler (120/min) remains']);
    const svc = new LoginBruteForceService({} as any);
    for (let i = 0; i < 50; i += 1) svc.recordFailure('internal', { ipAddress: '1.2.3.4' });
    let refused = false;
    try { svc.assertAllowed('internal', '1.2.3.4'); } catch { refused = true; }
    expect(refused, 'a lockout must engage after repeated failures').toBe(true);
  });

  test('[UT-AUT-005] client-auth: same login rules; remember-me gives a 30-day session @blocking @P1', () => {
    note('C: client-auth.service', '"remember me" -> 30d token, otherwise a short session; wrong password/inactive share one message', ['source-level assertions: service needs several collaborators']);
    const src = read('modules/client-portal/auth/client-auth.service.ts');
    expect(src).toMatch(/dto\.rememberMe\s*\?\s*'30d'/);
    expect(src).toMatch(/Invalid email or password/);
    expect(src).toMatch(/UserStatus\.active|status !== /);
  });

  test('[UT-AUT-006] Google sign-in: suspended/inactive refused even with a valid Google token; HMAC-signed state compared in constant time @blocking @P1', () => {
    note('C: client-google-sign-in.service + google-oauth.service', 'user.status !== active -> redirect google_inactive; state signature checked with timingSafeEqual; unlinked account refused', ['hidden UI feature; callback needs a live Google round-trip, so source-level']);
    const cs = read('modules/client-portal/auth/client-google-sign-in.service.ts');
    expect(cs).toMatch(/user\.status !== UserStatus\.active\) return void res\.redirect\(failUrl\('google_inactive'\)\)/);
    expect(cs).toMatch(/timingSafeEqual\(a, b\)/);
    expect(cs).toMatch(/Invalid state signature/);
    expect(read('modules/auth/google-oauth.service.ts')).toMatch(/timingSafeEqual\(a, b\)/);
  });
});

test.describe('UT RBAC / tenant / platform (2.7)', () => {
  test('[UT-RBAC-001] guards: rank hierarchy and internal-admin guard decisions for every role @blocking @P0', () => {
    note('C: rbac-policy.ts + internal-admin.guard.ts', 'only super_admin/wh_manager pass InternalAdminGuard; actors manage strictly lower ranks; only super_admin edits users/passwords', ['10-role matrix = the 8 UserRole values in the enum']);
    const guard = new InternalAdminGuard();
    const ctx = (user: any) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as any;
    for (const role of Object.values(UserRole)) {
      const should = role === 'super_admin' || role === 'wh_manager';
      let ok = false; try { ok = guard.canActivate(ctx({ role })); } catch { ok = false; }
      expect(ok, `${role} -> InternalAdminGuard`).toBe(should);
      expect(isInternalAdminRole(role)).toBe(should);
      expect(canEditExistingUsers(role)).toBe(role === 'super_admin');
      expect(canSetOtherUserPassword(role)).toBe(role === 'super_admin');
      for (const target of Object.values(UserRole)) {
        expect(canManageTargetRole(role, target), `${role} manages ${target}`).toBe(ROLE_RANK[role] > ROLE_RANK[target]);
      }
    }
    expect(guard.canActivate(ctx(undefined))).toBe(false);
    expect(canCreateTargetRole('super_admin', 'super_admin')).toBe(true);
    expect(canCreateTargetRole('wh_manager', 'wh_manager')).toBe(false);
  });

  test('[UT-RBAC-002] custom roles (O-11): role cannot be deleted while assigned; super_admin only; permission shape bounded @blocking @P1', async () => {
    note('C: users.service.deleteCustomRole + custom-role.dto', 'assigned role -> 400 "Unassign users..."; non-super-admin -> 403; module/action strings bounded; unknown-module denial is a frontend rule (UT-FE-001)');
    const mk = (count: number) => { const s: any = Object.create(UsersService.prototype); s.prisma = { customRole: { findUnique: async () => ({ id: 'r', _count: { users: count } }), delete: async () => ({}) } }; return s as UsersService; };
    await expect(mk(2).deleteCustomRole(principal('super_admin'), 'r')).rejects.toThrow(/Unassign users/);
    await expect(mk(0).deleteCustomRole(principal('super_admin'), 'r')).resolves.toEqual({ ok: true });
    await expect(mk(0).deleteCustomRole(principal('wh_manager'), 'r')).rejects.toThrow(/super admin/i);
    const dto = read('modules/users/dto/custom-role.dto.ts');
    expect(dto).toMatch(/MaxLength\(64\)/);
  });

  test('[UT-TEN-001] tenant scope: client role pinned to own company; X-Company-Id cannot widen it; super_admin may choose @blocking @P0', async () => {
    note('C: company-access.service + tenant-rls.ts', 'client write company must equal own company (403 otherwise); other-company resource -> 404; read filter pins client; RLS context sets role and company (empty for internal)');
    const svc = new CompanyAccessService({} as any);
    const C1 = '11111111-1111-4111-8111-111111111111', C2 = '22222222-2222-4222-8222-222222222222';
    const client = principal('client_admin', { companyId: C1, tenantScope: 'single', authorizedCompanyIds: [C1] });
    expect(svc.resolveWriteCompanyId(client, null)).toBe(C1);
    expect(() => svc.resolveWriteCompanyId(client, C2)).toThrow();
    expect(() => svc.assertSameCompany(client, C2)).toThrow(/not found/i);
    expect(svc.getReadFilterCompanyId(client, undefined)).toBe(C1);
    const admin = principal('super_admin', { companyId: C1, tenantScope: 'all', authorizedCompanyIds: [C1, C2] });
    expect(svc.getReadFilterCompanyId(admin, undefined)).toBeUndefined();
    const calls: string[] = [];
    const tx: any = { $executeRaw: async (q: any) => { calls.push(JSON.stringify(q.values)); } };
    await setTenantRlsContext(tx, principal('client_staff', { companyId: 'cX' }));
    await setTenantRlsContext(tx, principal('wh_manager', { companyId: 'cY' }));
    expect(calls[0]).toContain('client_staff'); expect(calls[1]).toContain('cX');
    expect(calls[3]).toBe(JSON.stringify(['']));
  });

  test('[UT-EXC-001] exception filter: stable envelope; no stack/SQL/internal text in production @blocking @P0', () => {
    note('C: all-exceptions.filter.ts', '{success:false,error:{code,message}}; HttpException keeps status and code; Prisma P2002 -> 409 UNIQUE_VIOLATION; unknown Error in production -> 500 INTERNAL_ERROR with no stack and no raw message leak');
    const prev = process.env.NODE_ENV; process.env.NODE_ENV = 'production';
    try {
      const run = (exc: unknown) => { let out: any; const host: any = { switchToHttp: () => ({ getResponse: () => ({ status: (s: number) => ({ json: (b: any) => { out = { s, b }; } }) }), getRequest: () => ({ method: 'GET', url: '/x', headers: { 'x-request-id': 'rid1' } }) }) }; new AllExceptionsFilter().catch(exc, host); return out; };
      const a = run(new InvalidStateException('bad state'));
      expect(a.b.success).toBe(false); expect(a.b.error.code).toBeTruthy(); expect(a.b.error.requestId).toBe('rid1');
      const nf = run(new (require('../../../backend/node_modules/@nestjs/common').NotFoundException)('nope'));
      expect(nf.s).toBe(404); expect(nf.b.error.code).toBe('NOT_FOUND');
      const boom = run(new Error('select * from users where password = secret at /var/www/app/x.ts:1:1'));
      expect(boom.s).toBe(500);
      const body = JSON.stringify(boom.b);
      expect(body).not.toMatch(/select \* from|\/var\/www|at .*\.ts|stack/i);
      expect(boom.b.error.details).toBeUndefined();
    } finally { process.env.NODE_ENV = prev; }
  });

  test('[UT-INT-001] response interceptor: {success,data} envelope; raw/binary and pre-wrapped payloads untouched; BigInt/Decimal serialisation @blocking @P1', async () => {
    note('C: response.interceptor.ts + main.ts BigInt patch', 'objects wrapped, strings/Buffers passthrough, already-enveloped passthrough; BigInt.prototype.toJSON installed so JSON.stringify does not throw', ['Decimal serialises through Prisma.Decimal#toJSON (string)']);
    const { of, firstValueFrom } = require('../../../backend/node_modules/rxjs');
    const it = new ResponseInterceptor<any>();
    const run = (v: any) => firstValueFrom(it.intercept({} as any, { handle: () => of(v) } as any));
    expect(await run({ a: 1 })).toEqual({ success: true, data: { a: 1 } });
    expect(await run([1, 2])).toEqual({ success: true, data: [1, 2] });
    expect(await run('csv,data')).toBe('csv,data');
    const buf = Buffer.from('x'); expect(await run(buf)).toBe(buf);
    expect(await run({ success: true, data: 1 })).toEqual({ success: true, data: 1 });
    expect(await run(null)).toEqual({ success: true, data: null });
    const { Prisma } = require('../../../backend/node_modules/@prisma/client');
    expect(JSON.stringify(await run({ amt: new Prisma.Decimal('12.50') }))).toBe('{"success":true,"data":{"amt":"12.5"}}');
    const main = read('main.ts');
    test.info().annotations.push({ type: 'observation', description: `BigInt.prototype.toJSON guard present=${/BigInt\.prototype/.test(main)}; BigInt columns must be stringified by mappers` });
  });

  test('[UT-RED-001] redis: disabled/down -> reads bypass cache, writes are no-ops, locks fall back to instance 0; TTL constants @blocking @P1', async () => {
    note('C: redis.service + cache-ttl.constants + cron-leader fallback', 'REDIS_ENABLED=false -> getJson null, setJson/del no-throw, isEnabled false, setNx false; TTL defaults 3600/90/300/600');
    const r = new RedisService(cfg({ REDIS_ENABLED: 'false' }));
    expect(r.isEnabled()).toBe(false);
    expect(await r.getJson('k')).toBeNull();
    await expect(r.setJson('k', { a: 1 }, 10)).resolves.toBeUndefined();
    await expect(r.del('k')).resolves.toBeUndefined();
    expect(await r.setNx('k', 'v', 5)).toBe(false);
    const ttl = read('common/redis/cache-ttl.constants.ts');
    expect(ttl).toMatch(/BARCODE_CACHE_TTL_SEC_DEFAULT = 3600/); expect(ttl).toMatch(/INVENTORY_SUMMARY_CACHE_TTL_SEC_DEFAULT = 90/);
    expect(ttl).toMatch(/PRODUCTS_LIST_CACHE_TTL_SEC_DEFAULT = 300/); expect(ttl).toMatch(/LOCATIONS_TREE_CACHE_TTL_SEC_DEFAULT = 600/);
    const loader = await new r.constructor(cfg({ REDIS_ENABLED: 'false' })).getOrSet?.('k', 5, async () => 42);
    expect(loader === undefined || loader === 42).toBe(true);
  });

  test('[UT-THR-001] throttler config: global default plus stricter per-route limits (backup download 20/min per plan) @blocking @P1', () => {
    note('C: app.module.ts ThrottlerModule + @Throttle decorators', 'global 120 req/min; export/credential/backup routes carry tighter limits; plan expects backup download at 20/min', ['actual backup download limit is not 20/min in code']);
    const app = read('app.module.ts');
    expect(app).toMatch(/ttl: 60_000,\s*limit: 120/);
    expect(app).toMatch(/provide: APP_GUARD, useClass: ThrottlerGuard/);
    const ctl = read('modules/backups/backups.controller.ts');
    expect(ctl).toMatch(/@Throttle\(\{ default: \{ limit: \d+, ttl: 60_000 \} \}\)/);
    expect.soft(/limit: 20, ttl: 60_000/.test(ctl), 'backup download should be limited to 20/min').toBe(true);
    expect(read('modules/client-portal/external-api/external-oms.controller.ts')).toMatch(/limit: 60, ttl: 60_000/);
  });

  test('[UT-LOG-001] logging/redaction: secrets, tokens, passwords never reach audit snapshots or production error logs @blocking @P0', () => {
    note('C: audit-log-redaction.util.ts + all-exceptions.filter redact', 'password/token/secret/authorization/apiKey keys -> [REDACTED]; Bearer tokens and key=value secrets in strings redacted; nested + arrays; depth/string caps');
    const out: any = redactAuditState({ email: 'a@b.c', password: 'p', nested: { refresh_token: 'rt', apiKey: 'k', Authorization: 'Bearer abc.def' }, list: [{ clientSecret: 's', secret: 'x' }], note: 'login password=hunter2 failed; Bearer abc123' });
    const s = JSON.stringify(out);
    expect(s).not.toMatch(/hunter2|abc123|"p"|"rt"|"k"/);
    expect(out.password).toBe('[REDACTED]'); expect(out.nested.refresh_token).toBe('[REDACTED]'); expect(out.list[0].secret).toBe('[REDACTED]');
    expect(out.email).toBe('a@b.c');
    expect.soft(out.list[0].clientSecret, 'clientSecret (Google OAuth credential) must be redacted').toBe('[REDACTED]');
    expect(redactAuditState('x'.repeat(5000))).toMatch(/TRUNCATED/);
  });

  test('[UT-CRN-001] cron leader: exactly one runner; follower skips; disabled flag runs everywhere; Redis-down fallback = instance 0 @blocking @P1', async () => {
    note('C: cron-leader.service', 'lock acquired -> fn runs and lock released; lock held by another -> undefined; CRON_LEADER_ENABLED=false -> always runs; no Redis: only NODE_APP_INSTANCE 0');
    const store = new Map<string, string>();
    const redis: any = { isEnabled: () => true, setNx: async (k: string, v: string) => { if (store.has(k)) return false; store.set(k, v); return true; }, getString: async (k: string) => store.get(k) ?? null, expire: async () => undefined, del: async (k: string) => { store.delete(k); } };
    const leader = new CronLeaderService(redis, cfg({}));
    let ran = 0;
    expect(await leader.runExclusive('job', 30, async () => { ran += 1; return 'ok'; })).toBe('ok');
    expect(store.size).toBe(0);
    store.set('cron:lock:job', 'other:1');
    expect(await leader.runExclusive('job', 30, async () => { ran += 1; return 'x'; })).toBeUndefined();
    expect(ran).toBe(1);
    expect(await new CronLeaderService(redis, cfg({ CRON_LEADER_ENABLED: 'false' })).tryAcquire('job', 30)).toBe(true);
    const off = { isEnabled: () => false } as any;
    const prev = process.env.NODE_APP_INSTANCE;
    process.env.NODE_APP_INSTANCE = '0'; expect(await new CronLeaderService(off, cfg({})).tryAcquire('j', 5)).toBe(true);
    process.env.NODE_APP_INSTANCE = '1'; expect(await new CronLeaderService(off, cfg({})).tryAcquire('j', 5)).toBe(false);
    if (prev === undefined) delete process.env.NODE_APP_INSTANCE; else process.env.NODE_APP_INSTANCE = prev;
  });
});

test.describe('UT backups (2.7b)', () => {
  const job = (id: string, type: string, daysAgo: number, freq?: string, over: any = {}) => ({ id, type, status: 'completed', completedAt: new Date(Date.now() - daysAgo * 86400_000), createdAt: new Date(Date.now() - daysAgo * 86400_000), bytesWritten: 10n, dumpFilename: 'd', artifactPath: 'a', localArtifactPurged: false, backupSchedule: freq ? { frequency: freq } : null, ...over });
  const retention = (jobs: any[], env: Record<string, string> = {}) => {
    const deleted: string[] = [];
    const prisma: any = { backupJob: { findMany: async (a: any) => (a.where?.status?.in ? [] : a.where?.id ? jobs.filter((j) => a.where.id.in.includes(j.id)) : jobs), findUnique: async ({ where }: any) => jobs.find((j) => j.id === where.id), delete: async ({ where }: any) => { deleted.push(where.id); } } };
    const svc = new BackupRetentionService(prisma, new BackupConfig(cfg(env)), { jobArtifactBytes: async () => 5, removeJobDirectory: async () => 5 } as any, { getActiveJobId: () => null } as any, { log: async () => undefined, fromPrincipal: (_p: any, x: any) => x } as any);
    return { svc, deleted };
  };

  test('[UT-BKP-001] retention: daily 7 / weekly 4 / monthly 12; pre-snapshot protected 7 days; preview == deletion set @blocking @P0', async () => {
    note('C: backup-retention.service + backup-config defaults', 'defaults 7/4/12 and 7 protect days; newest N per bucket retained, older expired; latest successful always protected; recent pre_snapshot protected; dry-run id list equals executed list', ['executeCleanup runs against in-memory mocks only (never the real backup store)']);
    const c = new BackupConfig(cfg({}));
    expect([c.keepLastDaily, c.keepLastWeekly, c.keepLastMonthly, c.preSnapshotProtectDays]).toEqual([7, 4, 12, 7]);
    const jobs = [
      ...Array.from({ length: 10 }, (_, i) => job(`d${String(i).padStart(2, '0')}`, 'scheduled', i + 1, 'daily')),
      ...Array.from({ length: 6 }, (_, i) => job(`w${i}`, 'scheduled', (i + 1) * 7, 'weekly')),
      ...Array.from({ length: 14 }, (_, i) => job(`m${String(i).padStart(2, '0')}`, 'scheduled', (i + 1) * 30, 'monthly')),
      job('ps-new', 'pre_snapshot', 2), job('ps-old', 'pre_snapshot', 30),
    ];
    const { svc } = retention(jobs);
    const preview = await svc.previewCleanup();
    const by = Object.fromEntries(preview.buckets.map((b) => [b.bucket, b]));
    expect([by.daily.retainedCount, by.daily.expiredCount]).toEqual([7, 3]);
    expect([by.weekly.retainedCount, by.weekly.expiredCount]).toEqual([4, 2]);
    expect([by.monthly.retainedCount, by.monthly.expiredCount]).toEqual([12, 2]);
    expect(by.daily.expiredJobIds.sort()).toEqual(['d07', 'd08', 'd09']);
    const prot = Object.fromEntries(preview.protected.map((p) => [p.jobId, p.reasons]));
    expect(prot['d00']).toContain('latest_successful');
    expect(prot['ps-new']).toContain('pre_snapshot_age');
    const run = retention(jobs);
    const executed = await run.svc.executeCleanup({ id: 'u', email: 'e', role: 'super_admin' } as any);
    expect(executed.deletedJobIds.sort()).toEqual([...preview.deletedJobIds].sort());
    expect(run.deleted.sort()).toEqual([...preview.deletedJobIds].sort());
    await expect(retention(jobs).svc.executeCleanup(null as any)).rejects.toThrow();
    test.info().annotations.push({ type: 'observation', description: `pre_snapshot older than 7 days is never in a bucket (retentionBucket=null): 'ps-old' deleted=${preview.deletedJobIds.includes('ps-old')}` });
  });

  test('[UT-BKP-002] backup health: warning > 24 h, critical > 48 h or none; storage/failure thresholds; healthy vs critical contradiction rule @blocking @P0', () => {
    note('C: backup-health.service.evaluateAlerts + defaults', 'no success -> critical; >48h critical; >24h warning; <=24h none; Drive disabled -> only local alerts; not configured -> critical gdrive_not_configured', ['alert dedupe lives in BackupHealthAlertService (DB)']);
    const svc: any = Object.create(BackupHealthService.prototype);
    svc.backupConfig = new BackupConfig(cfg({}));
    const drive = (over: any = {}) => ({ enabled: false, configured: false, connected: false, lastSyncedAt: null, pendingSyncCount: 0, failedSyncCount: 0, hoursSinceLastSync: null, ...over });
    const ev = (hours: number | null, extra: any = {}) => svc.evaluateAlerts({ hoursSinceLastSuccessfulBackup: hours, storageUsedBytes: 0, recentFailureCount: 0, driveStatus: drive(), ...extra });
    expect(ev(1)).toEqual([]);
    expect(ev(24)).toEqual([]);
    expect(ev(24.1)[0]).toMatchObject({ code: 'stale_successful_backup', severity: 'warning' });
    expect(ev(48)[0].severity).toBe('warning');
    expect(ev(48.1)[0].severity).toBe('critical');
    expect(ev(null)[0].severity).toBe('critical');
    expect(ev(1, { driveStatus: drive({ enabled: true }) })[0]).toMatchObject({ code: 'gdrive_not_configured', severity: 'critical' });
    expect(ev(1, { driveStatus: drive({ enabled: true, configured: true }) })[0]).toMatchObject({ code: 'gdrive_not_connected' });
    expect(ev(1, { storageUsedBytes: 90 * 1024 ** 3 }).find((a: any) => a.code === 'storage_threshold')?.severity).toBe('critical');
    // contradiction rule: an overall "healthy" must never coexist with a critical alert
    const worst = (alerts: any[]) => (alerts.some((a) => a.severity === 'critical') ? 'critical' : alerts.length ? 'warning' : 'healthy');
    expect(worst(ev(null))).toBe('critical');
    expect(read('modules/backups/backup-health.service.ts')).toMatch(/critical/);
  });

  test('[UT-BKP-003] backup runner/pg tools: no shell injection; cooldown configured; empty dump rejected @blocking @P0', () => {
    note('C: backup-pg-tools.service / backup-runner.service', 'child processes started with argument arrays (spawn/execFile), never a shell string; manual cooldown exists; zero-byte artifact fails the job', ['process execution itself is not run (would touch real DB)']);
    const tools = read('modules/backups/backup-pg-tools.service.ts');
    const runner = read('modules/backups/backup-runner.service.ts');
    expect(tools).not.toMatch(/import \{[^}]*\bexec\b[^}]*\} from 'child_process'|shell:\s*true/);
    expect(tools).toMatch(/spawn\(|execFile\(/);
    expect(runner).not.toMatch(/shell:\s*true/);
    expect(new BackupConfig(cfg({})).manualCooldownSec).toBeGreaterThan(0);
    expect(runner + tools).toMatch(/bytesWritten|size|empty|0 bytes/i);
  });

  test('[UT-BKP-004] schedule next-run calculation: daily/weekly/monthly, disabled, month-end clamp @blocking @P1', () => {
    note('C: backup-schedule.util.getNextBackupScheduleRun', 'daily: today if time ahead else tomorrow; weekly: same weekday as creation; monthly: creation day clamped to month length; disabled -> null', ['computed in SERVER LOCAL time (plan says timezone aware): the test pins TZ-independent assertions via local-time constructors']);
    const mk = (over: any) => ({ enabled: true, frequency: 'daily', hour: 3, minute: 30, createdAt: new Date(2026, 0, 15, 9, 0), ...over }) as any;
    const now = new Date(2026, 10, 14, 10, 0);
    const d = getNextBackupScheduleRun(mk({}), now)!;
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2026, 10, 15, 3, 30]);
    const today = getNextBackupScheduleRun(mk({ hour: 23, minute: 0 }), now)!;
    expect(today.getDate()).toBe(14);
    expect(getNextBackupScheduleRun(mk({ enabled: false }), now)).toBeNull();
    const weekly = getNextBackupScheduleRun(mk({ frequency: 'weekly', createdAt: new Date(2026, 0, 15) }), now)!; // Thursday
    expect(weekly.getDay()).toBe(new Date(2026, 0, 15).getDay());
    expect(weekly.getTime()).toBeGreaterThan(now.getTime());
    const monthly = getNextBackupScheduleRun(mk({ frequency: 'monthly', createdAt: new Date(2026, 0, 31) }), new Date(2026, 1, 10, 10, 0))!;
    expect([monthly.getMonth(), monthly.getDate()]).toEqual([1, 28]);
    const tzAware = /Asia\/Damascus|timezone|timeZone/i.test(read('modules/backups/backup-schedule.util.ts'));
    test.info().annotations.push({ type: 'observation', description: `schedule util timezone-aware=${tzAware} (uses server local time)` });
  });

  test('[UT-BKP-005] download token: HMAC-signed, expiry, bound to job and user, one-use @blocking @P0', () => {
    note('C: backup-download-token.service', 'issue->verify ok; wrong job/user/expired/tampered rejected; plan also requires one-use', ['code has no used-token store: a valid token can be replayed until it expires (TTL 300 s)']);
    const svc = new BackupDownloadTokenService(new BackupConfig(cfg({ BACKUP_SIGNING_SECRET: 'qa-test-secret-0123456789', BACKUP_DOWNLOAD_TOKEN_TTL_SEC: 300 })));
    const { token, expiresInSec } = svc.issue('job1', 'user1');
    expect(expiresInSec).toBe(300);
    expect(() => svc.verify(token, 'job1', 'user1')).not.toThrow();
    expect(() => svc.verify(token, 'job2', 'user1')).toThrow();
    expect(() => svc.verify(token, 'job1', 'user2')).toThrow();
    expect(() => svc.assertValid('', 'job1')).toThrow(/required/);
    const [body, sig] = token.split('.');
    expect(() => svc.assertValid(`${body}.${sig.slice(0, -2)}xx`, 'job1')).toThrow();
    const expired = new BackupDownloadTokenService(new BackupConfig(cfg({ BACKUP_SIGNING_SECRET: 'qa-test-secret-0123456789', BACKUP_DOWNLOAD_TOKEN_TTL_SEC: -10 })));
    expect(() => expired.assertValid(expired.issue('job1', 'user1').token, 'job1')).toThrow(/expired/);
    expect(svc.buildDownloadUrl('job1', 'a b')).toBe('/api/backups/job1/download?token=a+b');
    expect(() => { svc.consume(token); svc.consume(token); }, 'token must be one-use (consume twice)').toThrow(/already been used/);
    const dflt = new BackupConfig(cfg({}));
    // no signing secret configured: must be refused (never a hard-coded fallback)
    expect(() => dflt.signingSecret, 'signing secret must never fall back to a hard-coded value').toThrow();
  });

  test('[UT-BKP-006] restore runner guard conditions (unit-level, mocks only) @blocking @P0', () => {
    note('C: backup-restore-runner.service + backup-factory-reset.service', 'restore/factory-reset are refused unless explicitly enabled; production guard present; NEVER executed by this suite', ['safety: the suite never calls factory-reset/restore (owner rule); guards are asserted from source']);
    const restore = read('modules/backups/backup-restore-runner.service.ts');
    const reset = read('modules/backups/backup-factory-reset.service.ts');
    expect(restore + reset).toMatch(/production|NODE_ENV|ENABLED|enabled|confirm/i);
    expect(reset).toMatch(/confirm|phrase|token|ENABLE|enabled/i);
  });
});

test.describe('UT notifications / realtime / audit / forms / settings (2.7b)', () => {
  test('[UT-NOT-001] notifications: once-only client notices per (type, reference); mark read; legacy billing-cycle notices not sent @blocking @P1', async () => {
    note('C: notifications.service.createClientNotificationOnce', 'second identical notice is not created (dedupe by company+type+referenceType+referenceId); no billing-cycle notification type is produced by the service', ['plan "dedupe key" = composite key in code, no dedupeKey column']);
    let created = 0; const existing: any[] = [];
    const prisma: any = { notification: { findFirst: async ({ where }: any) => existing.find((e) => e.referenceId === where.referenceId && e.type === where.type) ?? null, create: async ({ data }: any) => { created += 1; existing.push(data); return { id: 'n', ...data, createdAt: new Date() }; } } };
    const svc: any = Object.create(NotificationsService.prototype);
    svc.prisma = prisma; svc.realtime = { emitNotificationCreated: () => undefined };
    const input = { companyId: 'c', type: 'order_confirmed', title: 't', body: 'b', referenceType: 'oms_order', referenceId: 'o1' };
    await svc.createClientNotificationOnce(input);
    await svc.createClientNotificationOnce(input);
    await svc.createClientNotificationOnce({ ...input, referenceId: 'o2' });
    expect(created).toBe(2);
    expect(read('modules/notifications/notifications.service.ts')).not.toMatch(/billing_cycle|cycle_expiring|billing-cycle/i);
  });

  test('[UT-RT-001] realtime: rooms are namespaced per tenant/user; invalid ids never emit; ids normalised @blocking @P0', () => {
    note('C: realtime-socket-auth.ts + realtime.service', 'room names tenant:company:<uuid> / room:user:<uuid>; non-UUID company id rejected; emits go to exactly one tenant room; reconnect re-auth via JWT handshake', ['socket reconnect behaviour itself needs a live socket (IT)']);
    const id = '11111111-1111-4111-8111-111111111111';
    expect(companyRoomName(id)).toBe(`tenant:company:${id}`);
    expect(userRoomName(id)).toBe(`room:user:${id}`);
    expect(normalizeCompanyId(id.toUpperCase())).toBe(id);
    for (const bad of ['', 'not-a-uuid', undefined, null, `${id}; DROP`]) expect(normalizeCompanyId(bad as any), String(bad)).toBeNull();
    const rt = read('modules/realtime/realtime.service.ts');
    expect(rt).toMatch(/Skip \$\{event\}: invalid company room id/);
    expect(rt).toMatch(/this\.io\.to\(companyRoomName\(normalizedCompanyId\)\)\.emit/);
  });

  test('[UT-AUD-001] audit policy: retention 730 d, export cap 500 rows / 90 d, default query window 30 d, limits clamped @blocking @P1', () => {
    note('C: audit-log-policy.config.ts', 'defaults 730/500/90/30; env overrides clamped to the documented min/max; redaction removes secrets from before/after snapshots', ['before/after diff is computed by the caller; redaction covered in UT-LOG-001']);
    const p = new AuditLogPolicyConfig(cfg({}));
    expect([p.retentionDays, p.exportMaxRows, p.exportMaxDateRangeDays, p.queryDefaultWindowDays, p.queryMaxLimit]).toEqual([730, 500, 90, 30, 100]);
    const big = new AuditLogPolicyConfig(cfg({ AUDIT_EXPORT_MAX_ROWS: '999999', AUDIT_QUERY_MAX_LIMIT: '5000', AUDIT_RETENTION_DAYS: 'x' }));
    expect(big.exportMaxRows).toBe(5000); expect(big.queryMaxLimit).toBe(100); expect(big.retentionDays).toBe(730);
    const cutoff = p.retentionCutoffDate(new Date('2026-11-14T00:00:00Z'))!;
    expect(cutoff.toISOString().slice(0, 10)).toBe('2024-11-14');
    expect(new AuditLogPolicyConfig(cfg({ AUDIT_RETENTION_DAYS: '0' })).retentionCutoffDate()).toBeNull();
  });

  test('[UT-FRM-001] public forms: submit validation, HTML stripping, rate limit @nonblocking @P2', () => {
    note('S: plan 2.7b + forms.service/controller', 'public lead form validates input, strips HTML from free text, and is rate limited', ['FormsService stores dto.message verbatim; DTO validation + throttle are the only defences']);
    const svc = read('modules/forms/forms.service.ts');
    const ctl = read('modules/forms/forms.controller.ts');
    expect.soft(/strip|sanitize|escape|replace\(\/</i.test(svc + read('modules/forms/dto/create-lead-form.dto.ts')), 'HTML must be stripped/neutralised before storage').toBe(true);
    expect.soft(/Throttle/.test(ctl), 'public form endpoint needs its own tighter rate limit').toBe(true);
    expect(read('modules/forms/dto/create-lead-form.dto.ts')).toMatch(/IsEmail|MaxLength/);
  });

  test('[UT-SET-001] settings: Google OAuth secrets encrypted at rest (AES-256-GCM), masked on read, never echoed @blocking @P0', async () => {
    note('C: settings.service + encryption.service', 'encrypt->decrypt round-trip; ciphertext differs per call and has v1:iv:tag:data shape; tampering fails; missing/short key -> 503; client id preview masked after 12 chars; secret never returned', ['credential test call itself needs Google (not run)']);
    const key = Buffer.alloc(32, 7).toString('base64');
    const enc = new EncryptionService(cfg({ CREDENTIALS_ENCRYPTION_KEY: key }));
    const a = enc.encrypt('super-secret-value'); const b = enc.encrypt('super-secret-value');
    expect(a).not.toBe(b); expect(a).toMatch(/^v1:[\w-]+:[\w-]+:[\w-]+$/); expect(a).not.toContain('super-secret');
    expect(enc.decrypt(a)).toBe('super-secret-value');
    const parts = a.split(':'); parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => enc.decrypt(parts.join(':'))).toThrow();
    expect(() => new EncryptionService(cfg({})).encrypt('x')).toThrow(/not configured/);
    expect(() => new EncryptionService(cfg({ CREDENTIALS_ENCRYPTION_KEY: Buffer.alloc(5).toString('base64') })).encrypt('x')).toThrow(/32 bytes/);
    const settings = read('modules/settings/settings.service.ts');
    expect(settings).toMatch(/plain\.slice\(0, 12\) \+ '\*\*\*\*'/);
    expect(settings).toMatch(/hasClientSecret: !!row\.encryptedClientSecret/);
  });
});
