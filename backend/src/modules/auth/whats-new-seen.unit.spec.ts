/** "What's new" (2026-12-26): the note an account closed is saved on that account and comes back with its profile. */
import { UserRole } from '@prisma/client';

import type { AuthPrincipal } from '../../common/auth/current-user.types';
import { APP_VALIDATION_OPTIONS, AppValidationPipe } from '../../common/validation/app-validation-pipe';
import { AuthService } from './auth.service';
import { WhatsNewSeenDto } from './dto/whats-new-seen.dto';

const user = { id: 'u1', role: UserRole.super_admin, companyId: null } as AuthPrincipal;

function service(whatsNewSeen: string | null) {
  const update = jest.fn().mockResolvedValue({});
  const svc = Object.create(AuthService.prototype) as AuthService;
  Object.assign(svc, {
    prisma: {
      user: { findUnique: jest.fn().mockResolvedValue({ fullName: 'A', whatsNewSeen }), update },
      worker: { findUnique: jest.fn().mockResolvedValue(null) },
    },
  });
  return { svc, update };
}

describe("What's new: seen", () => {
  it('writes only the signed-in account', async () => {
    const { svc, update } = service(null);
    await svc.markWhatsNewSeen(user, '2026-12-26-prepaid');
    expect(update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { whatsNewSeen: '2026-12-26-prepaid' }, select: { id: true } });
  });

  it('the profile says which note was seen last, or null', async () => {
    expect((await service('2026-12-26-prepaid').svc.getProfile(user)).whatsNewSeen).toBe('2026-12-26-prepaid');
    expect((await service(null).svc.getProfile(user)).whatsNewSeen).toBeNull();
  });

  it('takes a short id only', async () => {
    const pipe = new AppValidationPipe(APP_VALIDATION_OPTIONS);
    const parse = (id: unknown) => pipe.transform({ id }, { type: 'body', metatype: WhatsNewSeenDto });
    await expect(parse('2026-12-26-prepaid')).resolves.toMatchObject({ id: '2026-12-26-prepaid' });
    for (const bad of ['', 'a'.repeat(65), '<b>x</b>', 5, null, undefined]) await expect(parse(bad)).rejects.toThrow();
  });
});
