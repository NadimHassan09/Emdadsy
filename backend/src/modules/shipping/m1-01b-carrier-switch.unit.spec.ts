/** M1-01b U6 (FIN-0220, D-023): PATCH shipping/providers/:code/webhooks. Mocks only. */
import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException, RequestMethod } from '@nestjs/common';

import { AuthGroup, userRoleToAuthGroup } from '../../common/auth/auth-groups';
import { ROLES_KEY } from '../../common/auth/roles.decorator';
import { CarrierEventsService } from './carrier-events.service';
import { ShippingController } from './shipping.controller';
import { ShippingService } from './shipping.service';

const principal = (role: string) =>
  ({ id: `u-${role}`, email: `${role}@test.com`, role, companyId: null, tenantScope: 'all', authorizedCompanyIds: [] }) as never;

function setup(current: boolean | null = true) {
  const provider = current === null ? null : { id: 'prov-1', code: 'FATIH_CARGO', webhooksEnabled: current };
  const tx = { shippingProvider: { update: jest.fn() } };
  const prisma: any = {
    shippingProvider: { findUnique: jest.fn().mockResolvedValue(provider) },
    $transaction: jest.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
  };
  const audit: any = {
    logTx: jest.fn().mockResolvedValue(undefined),
    fromPrincipal: jest.fn((p: any, patch: any) => ({ actorId: p.id, actorRole: p.role, ...patch })),
  };
  const svc = new CarrierEventsService(prisma, {} as never, audit, {} as never);
  return { svc, prisma, tx, audit };
}

describe('M1-01b FIN-0220 U6 the per-carrier webhook switch (PATCH shipping/providers/:code/webhooks)', () => {
  it('M1-01b FIN-0220 U6 the route is PATCH shipping/providers/:code/webhooks, admin portal only', () => {
    expect(Reflect.getMetadata('path', ShippingController.prototype.setProviderWebhooks)).toBe('providers/:code/webhooks');
    expect(Reflect.getMetadata('method', ShippingController.prototype.setProviderWebhooks)).toBe(RequestMethod.PATCH);
    expect(Reflect.getMetadata('path', ShippingController)).toBe('shipping');
    expect(Reflect.getMetadata(ROLES_KEY, ShippingController)).toEqual([AuthGroup.ADMIN]);
    // wh_operator is not in the ADMIN group, so the class guard already refuses it.
    expect(userRoleToAuthGroup('wh_operator' as never)).toBe(AuthGroup.OPERATOR);
  });

  it.each(['wh_operator', 'finance', 'viewer', 'inventory_controller'])('M1-01b FIN-0220 U6 %s is refused (403) and nothing changes', async (role) => {
    const { svc, prisma, audit } = setup();
    await expect(svc.setProviderWebhooks('FATIH_CARGO', principal(role), { enabled: false, reason: 'carrier is sending wrong data' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(audit.logTx).not.toHaveBeenCalled();
  });

  it.each(['super_admin', 'wh_manager'])('M1-01b FIN-0220 U6 %s may switch it off; the change is audited with the reason', async (role) => {
    const { svc, tx, audit } = setup(true);
    const res = await svc.setProviderWebhooks('fatih_cargo', principal(role), { enabled: false, reason: '  wrong delivered events  ' });
    expect(res).toEqual({ ok: true, code: 'FATIH_CARGO', enabled: false, changed: true });
    expect(tx.shippingProvider.update).toHaveBeenCalledWith({ where: { id: 'prov-1' }, data: { webhooksEnabled: false } });
    expect(audit.logTx).toHaveBeenCalledTimes(1);
    expect(audit.logTx.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        action: 'SHIPPING_PROVIDER_WEBHOOKS_DISABLED',
        resourceType: 'shipping_provider',
        resourceId: 'prov-1',
        previousState: { webhooksEnabled: true },
        newState: expect.objectContaining({ webhooksEnabled: false, reason: 'wrong delivered events', replayed: false }),
      }),
    );
  });

  it('M1-01b FIN-0220 U6 turning it back on is audited and does NOT replay missed events (it only flips the flag)', async () => {
    const { svc, tx, audit, prisma } = setup(false);
    const res = await svc.setProviderWebhooks('FATIH_CARGO', principal('super_admin'), { enabled: true, reason: 'carrier fixed their data' });
    expect(res.changed).toBe(true);
    expect(audit.logTx.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        action: 'SHIPPING_PROVIDER_WEBHOOKS_ENABLED',
        newState: expect.objectContaining({ replayed: false }),
      }),
    );
    // Only the provider row is written: no event rows are read or reapplied.
    expect(Object.keys(tx)).toEqual(['shippingProvider']);
    expect(Object.keys(prisma).sort()).toEqual(['$transaction', 'shippingProvider']);
  });

  it('M1-01b FIN-0220 U6 the reason is required: 3 to 500 characters, trimmed', async () => {
    const { svc, audit } = setup();
    for (const reason of ['', '  ', 'ab', '   a  ', undefined, 7]) {
      await expect(svc.setProviderWebhooks('FATIH_CARGO', principal('super_admin'), { enabled: false, reason })).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(
      svc.setProviderWebhooks('FATIH_CARGO', principal('super_admin'), { enabled: false, reason: 'x'.repeat(501) }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.setProviderWebhooks('FATIH_CARGO', principal('super_admin'), { enabled: false, reason: 'x'.repeat(500) }),
    ).resolves.toEqual(expect.objectContaining({ changed: true }));
    await expect(
      svc.setProviderWebhooks('FATIH_CARGO', principal('super_admin'), { enabled: 'no', reason: 'valid reason' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(audit.logTx).toHaveBeenCalledTimes(1);
  });

  it('M1-01b FIN-0220 U6 an unknown carrier is a 404; setting the value it already has writes nothing and logs nothing', async () => {
    expect(
      await setup(null).svc.setProviderWebhooks('NOPE', principal('super_admin'), { enabled: false, reason: 'valid reason' }).catch((e) => e),
    ).toBeInstanceOf(NotFoundException);
    const { svc, prisma, audit } = setup(true);
    const res = await svc.setProviderWebhooks('FATIH_CARGO', principal('super_admin'), { enabled: true, reason: 'valid reason' });
    expect(res.changed).toBe(false);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(audit.logTx).not.toHaveBeenCalled();
  });

  it('M1-01b FIN-0220 U6 the provider list tells the admin page the switch state (existing carriers are ON)', () => {
    const svc = Object.create(ShippingService.prototype) as ShippingService & { registry: unknown; encryption: unknown };
    Object.assign(svc, { registry: { has: () => false }, encryption: { decrypt: (s: string) => s } });
    const view = (svc as unknown as { toProviderView: (p: unknown) => { webhooksEnabled: boolean } }).toProviderView({
      id: 'p', code: 'SILA_SY', name: 'Sila', enabled: true, webhooksEnabled: false, connection: null,
    });
    expect(view.webhooksEnabled).toBe(false);
    const on = (svc as unknown as { toProviderView: (p: unknown) => { webhooksEnabled: boolean } }).toProviderView({
      id: 'p', code: 'SILA_SY', name: 'Sila', enabled: true, webhooksEnabled: true, connection: null,
    });
    expect(on.webhooksEnabled).toBe(true);
  });
});
