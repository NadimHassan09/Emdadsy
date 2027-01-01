/** D-190: the lira guide a shop user closed is saved on that account, and both sign-in and the profile say so. */
import { UserRole, UserStatus } from '@prisma/client';

import type { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { ClientAuthService } from './client-auth.service';

const user = { id: 'u1', role: 'client_staff', companyId: 'c1' } as ClientPrincipal;

function service(whatsNewSeen: string | null) {
  const row = {
    id: 'u1', email: 'a@b.test', fullName: 'A', role: UserRole.client_staff, companyId: 'c1', status: UserStatus.active,
    passwordHash: 'x', avatarPath: null, googleSub: null, googleEmail: null, company: { name: 'Shop' },
  };
  // Like Prisma: only the asked fields come back, so a field missing from a select is missing here too.
  const findUnique = jest.fn(({ select }: { select: Record<string, unknown> }) =>
    Promise.resolve(Object.fromEntries(Object.entries({ ...row, whatsNewSeen }).filter(([k]) => k in select))),
  );
  const update = jest.fn().mockResolvedValue({});
  const svc = Object.create(ClientAuthService.prototype) as ClientAuthService;
  Object.assign(svc, {
    prisma: { user: { findUnique, findFirst: findUnique, update }, company: { findUnique: jest.fn().mockResolvedValue({ status: 'active', name: 'Shop' }) } },
    password: { verify: jest.fn().mockResolvedValue(true), isLegacyScrypt: () => false },
    config: { get: () => undefined },
    jwt: { signAsync: jest.fn().mockResolvedValue('token') },
    loginBruteForce: { assertAllowed: jest.fn(), assertNotBlocked: jest.fn(), recordSuccess: jest.fn(), recordFailure: jest.fn() },
  });
  return { svc, update };
}

describe('the shop guide: seen', () => {
  it('writes only the signed-in account', async () => {
    const { svc, update } = service(null);
    await svc.markWhatsNewSeen(user, '2027-01-01-lira-guide');
    expect(update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { whatsNewSeen: '2027-01-01-lira-guide' }, select: { id: true } });
  });

  it.each(['2027-01-01-lira-guide', null])('the profile says what was seen last (%s)', async (seen) => {
    expect((await service(seen).svc.getMe(user)).whatsNewSeen).toBe(seen);
  });

  it.each(['2027-01-01-lira-guide', null])('signing in says it too, or the guide would come back after every sign-in (%s)', async (seen) => {
    const answer = await service(seen).svc.login({ email: 'a@b.test', password: 'p' } as never, { headers: {}, ip: '127.0.0.1' } as never, undefined as never);
    expect(answer.user.whatsNewSeen).toBe(seen);
  });
});
