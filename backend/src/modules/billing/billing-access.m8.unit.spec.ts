import { CompanyStatus } from '@prisma/client';

import {
  assertClientWriteAllowed,
  canSignInToClientPortal,
  isClientPortalReadOnly,
} from '../../common/auth/client-portal-account-access';
import { BillingAccessService } from './billing-access.service';

function prismaWith(opts: {
  status?: CompanyStatus | null;
  plan?: boolean;
  cycleEndsAt?: Date | null;
  cutover?: boolean;
}) {
  return {
    company: {
      findUnique: jest.fn(async () => (opts.status === null ? null : { status: opts.status ?? CompanyStatus.active })),
    },
    financialPolicy: { findUnique: jest.fn(async () => (opts.cutover ? { value: 'true' } : null)) },
    clientFinancialAccount: { findUnique: jest.fn(async () => null) },
    billingPlan: { findFirst: jest.fn(async () => (opts.plan ? { id: 'plan-1' } : null)) },
    billingCycle: {
      findFirst: jest.fn(async () => (opts.cycleEndsAt ? { id: 'cycle-1', endsAt: opts.cycleEndsAt } : null)),
    },
  };
}

describe('FIN-0069 operational gate (first part)', () => {
  it('FIN-0069 an active company with an active plan may operate, with or without a current cycle', async () => {
    const noCycle = new BillingAccessService(prismaWith({ plan: true, cycleEndsAt: null }) as never);
    await expect(noCycle.assertOperationalBilling('c1')).resolves.toBeUndefined();
    await expect(noCycle.getOperationalAccess('c1')).resolves.toMatchObject({ operationalAllowed: true });

    const inCycle = new BillingAccessService(
      prismaWith({ plan: true, cycleEndsAt: new Date(Date.now() + 30 * 86_400_000) }) as never,
    );
    await expect(inCycle.assertOperationalBilling('c1')).resolves.toBeUndefined();
    await expect(inCycle.getOperationalAccess('c1')).resolves.toMatchObject({ operationalAllowed: true, accountStatus: 'active' });
  });

  it('FIN-0069 a company without an active plan is refused', async () => {
    const svc = new BillingAccessService(prismaWith({ plan: false }) as never);
    await expect(svc.assertOperationalBilling('c1')).rejects.toMatchObject({ code: 'BILLING_PLAN_REQUIRED' });
    await expect(svc.getOperationalAccess('c1')).resolves.toMatchObject({ operationalAllowed: false, accountStatus: 'no_plan' });
  });

  it('FIN-0069 a restricted company is still refused (expired cycle without renewal)', async () => {
    const svc = new BillingAccessService(prismaWith({ status: CompanyStatus.restricted, plan: true }) as never);
    await expect(svc.assertOperationalBilling('c1')).rejects.toMatchObject({ code: 'BILLING_CYCLE_EXPIRED' });
  });
});

describe('FIN-0215 suspended company: read only', () => {
  it('FIN-0215 creating anything for a suspended company is refused with a clear message', async () => {
    const svc = new BillingAccessService(prismaWith({ status: CompanyStatus.suspended, plan: true }) as never);
    await expect(svc.assertOperationalBilling('c1')).rejects.toMatchObject({ code: 'COMPANY_SUSPENDED' });
    await expect(svc.getOperationalAccess('c1')).resolves.toMatchObject({
      operationalAllowed: false,
      accountStatus: 'suspended',
    });
  });

  it('FIN-0215 a suspended company may sign in to the client portal, read only; archived may not', () => {
    expect(canSignInToClientPortal(CompanyStatus.active)).toBe(true);
    expect(canSignInToClientPortal(CompanyStatus.suspended)).toBe(true);
    expect(canSignInToClientPortal(CompanyStatus.archived)).toBe(false);
    expect(canSignInToClientPortal(null)).toBe(false);
    expect(isClientPortalReadOnly(CompanyStatus.suspended)).toBe(true);
    expect(isClientPortalReadOnly(CompanyStatus.active)).toBe(false);
  });

  it('FIN-0215 a read-only client may read and manage its own session but change nothing else', () => {
    const ro = { readOnly: true };
    expect(() => assertClientWriteAllowed(ro, 'GET', '/api/client/oms/orders')).not.toThrow();
    expect(() => assertClientWriteAllowed(ro, 'POST', '/api/client/auth/logout')).not.toThrow();
    expect(() => assertClientWriteAllowed(ro, 'POST', '/api/client/auth/change-password')).not.toThrow();
    for (const [method, path] of [
      ['POST', '/api/client/oms/orders'],
      ['POST', '/api/client/order-import/commit'],
      ['POST', '/api/client/products'],
      ['PATCH', '/api/client/products/1'],
      ['POST', '/api/client/inbound-orders?x=1'],
      ['DELETE', '/api/client/webhooks/1'],
    ]) {
      expect(() => assertClientWriteAllowed(ro, method, path)).toThrow(/suspended and read only/);
    }
    expect(() => assertClientWriteAllowed({ readOnly: false }, 'POST', '/api/client/oms/orders')).not.toThrow();
    expect(() => assertClientWriteAllowed(undefined, 'POST', '/api/client/oms/orders')).not.toThrow();
  });
});
