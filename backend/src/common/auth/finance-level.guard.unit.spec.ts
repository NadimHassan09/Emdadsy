import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';

import { CodController } from '../../modules/cod/cod.controller';
import { BillingController } from '../../modules/billing/billing.controller';
import {
  FINANCE_LEVEL_KEY,
  FinanceLevelGuard,
  assertFinanceLevel,
  hasFinanceLevel,
} from './finance-level.guard';

const ALL = [
  'super_admin',
  'wh_manager',
  'finance',
  'viewer',
  'wh_operator',
  'inventory_controller',
  'client_admin',
  'client_staff',
];
const allowed = (level: Parameters<typeof hasFinanceLevel>[1]) => ALL.filter((r) => hasFinanceLevel(r, level));

describe('FIN-0002 finance role rule', () => {
  it('FIN-0002 finance write allowed only for super_admin, wh_manager, finance', () => {
    expect(allowed('write')).toEqual(['super_admin', 'wh_manager', 'finance']);
  });
  it('FIN-0002 finance read allowed also for viewer', () => {
    expect(allowed('read')).toEqual(['super_admin', 'wh_manager', 'finance', 'viewer']);
  });
  it('FIN-0002 wh_operator may read COD and switch Pending and Available but not adjust, retry or touch plans', () => {
    expect(hasFinanceLevel('wh_operator', 'cod-read')).toBe(true);
    expect(hasFinanceLevel('wh_operator', 'cod-status')).toBe(true);
    expect(hasFinanceLevel('wh_operator', 'write')).toBe(false);
    expect(hasFinanceLevel('wh_operator', 'read')).toBe(false);
  });
  it('FIN-0002 inventory_controller has no finance access', () => {
    for (const l of ['read', 'write', 'cod-read', 'cod-status'] as const) {
      expect(hasFinanceLevel('inventory_controller', l)).toBe(false);
      expect(hasFinanceLevel('client_admin', l)).toBe(false);
    }
  });
  it('FIN-0002 viewer cannot change a COD status', () => {
    expect(hasFinanceLevel('viewer', 'cod-status')).toBe(false);
    expect(() => assertFinanceLevel({ role: 'viewer' } as never, 'cod-status')).toThrow(ForbiddenException);
  });

  it('FIN-0002 every COD route declares its finance access level', () => {
    const expected: Record<string, string> = {
      list: 'cod-read',
      lookupByScan: 'cod-read',
      exportRecords: 'cod-read',
      exportRecordsPdf: 'cod-read',
      // Owner 2026-12-07: the same exports with the ticked rows in a POST body.
      exportRecordsPost: 'cod-read',
      exportRecordsPdfPost: 'cod-read',
      findOne: 'cod-read',
      byOrder: 'cod-read',
      statusCounts: 'cod-read',
      setStatusByScan: 'cod-status',
      setStatus: 'cod-status',
      retry: 'write',
      adjust: 'write',
      // D-142: a delivered order's COD to 0 (broken product): owner, admins, warehouse staff, finance.
      zeroAfterDelivery: 'cod-status',
      // D-146: change the COD (0 allowed, or broken units): same people as Set COD to 0.
      setAmount: 'cod-status',
      setOrderAmount: 'cod-status',
    };
    const proto = CodController.prototype as unknown as Record<string, unknown>;
    const handlers = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor');
    expect(handlers.sort()).toEqual(Object.keys(expected).sort());
    for (const h of handlers) {
      const fn = proto[h] as object;
      expect([h, Reflect.getMetadata(FINANCE_LEVEL_KEY, fn)]).toEqual([h, expected[h]]);
      expect(Reflect.getMetadata(GUARDS_METADATA, fn)).toContain(FinanceLevelGuard);
    }
  });

  it('FIN-0002 plan write routes allow finance', () => {
    const proto = BillingController.prototype as unknown as Record<string, object>;
    for (const h of ['createPlan', 'updatePlan', 'renewPlan']) {
      expect([h, Reflect.getMetadata(FINANCE_LEVEL_KEY, proto[h])]).toEqual([h, 'write']);
    }
  });

  it('FIN-0002 guard without a level fails closed', () => {
    const guard = new FinanceLevelGuard({ getAllAndOverride: () => undefined } as never);
    const ctx = {
      getHandler: () => null,
      getClass: () => null,
      switchToHttp: () => ({ getRequest: () => ({ user: { role: 'super_admin' } }) }),
    } as never;
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });
});
