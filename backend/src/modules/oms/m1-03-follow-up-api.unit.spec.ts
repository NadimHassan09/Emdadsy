import 'reflect-metadata';

import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { clientTimelineEvents } from '../client-portal/shared/client-payload-scrub';
import { FinancialPoliciesService } from '../financial/financial-policies.service';
import { MarkFollowedUpDto } from './dto/oms-movement-entry.dto';
import { failedAttemptOrFollowUpWhere } from './oms-failed-attempt-filter';
import { OmsOrdersService } from './oms-orders.service';

/** M1-03 (D-128, D-135): the API side of the "needs follow-up" flag. */
describe('M1-03 follow-up flag API (D-135)', () => {
  it('M1-03 the client timeline drops the follow-up events whole and keeps the rest', () => {
    const events = [
      { eventType: 'order.follow_up_flagged', payload: { failureCount: 3 } },
      { eventType: 'order.follow_up_cleared', payload: { reason: 'followed_up' } },
      { eventType: 'order.movement_entry', payload: { labelKey: 'contacted_no_answer', comment: 'internal' } },
    ];
    const shown = clientTimelineEvents(events) as Array<{ eventType: string; payload: Record<string, unknown> }>;
    expect(shown.map((e) => e.eventType)).toEqual(['order.movement_entry']);
    expect('comment' in shown[0].payload).toBe(false);
  });

  it('P-012 staff and clients get the same orders under "With a failed attempt" (4 in admin, 3 in the client portal before)', () => {
    const rule = JSON.stringify(failedAttemptOrFollowUpWhere());
    expect(rule).toContain('followUpFlags');
    expect(rule).toContain('"clearedAt":null');
    expect(rule).toContain('delivery_failed');
    const svc = Object.create(OmsOrdersService.prototype) as OmsOrdersService;
    Object.assign(svc, { companyAccess: { assertCompanyAccess: () => undefined } });
    const whereFor = (role: string) =>
      JSON.stringify(
        svc.buildListWhere(
          { id: 'u', role, companyId: 'c1', tenantScope: 'company', authorizedCompanyIds: ['c1'] } as never,
          { limit: 50, offset: 0, companyId: 'c1', failedAttempt: true } as never,
        ),
      );
    expect(whereFor('client_admin')).toContain(rule);
    expect(whereFor('client_staff')).toBe(whereFor('client_admin'));
    expect(whereFor('super_admin')).toBe(whereFor('client_admin'));
  });

  it('M1-03 "Mark followed up" takes an optional note of at most 500 characters and nothing else', () => {
    const errs = (body: object) =>
      validateSync(plainToInstance(MarkFollowedUpDto, body), { whitelist: true, forbidNonWhitelisted: true });
    expect(errs({})).toHaveLength(0);
    expect(errs({ note: 'Called the customer' })).toHaveLength(0);
    expect(errs({ note: 'x'.repeat(501) }).length).toBeGreaterThan(0);
    expect(errs({ status: 'delivered' }).length).toBeGreaterThan(0);
  });

  it('M1-03 the threshold policy accepts a whole number from 1 to 20 only (default 3)', async () => {
    const upserts: unknown[] = [];
    const prisma = {
      financialPolicy: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockImplementation(async (a: unknown) => {
          upserts.push(a);
          return { key: 'contact_failure_follow_up_threshold', value: '5' };
        }),
      },
    };
    const service = new FinancialPoliciesService(prisma as never, { log: jest.fn() } as never);
    for (const bad of ['0', '21', '2.5', 'abc', '-1']) {
      await expect(service.updatePolicy('contact_failure_follow_up_threshold', bad)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(upserts).toHaveLength(0);
    await service.updatePolicy('contact_failure_follow_up_threshold', '5');
    expect(upserts).toHaveLength(1);
    expect(await service.getPolicyValue('contact_failure_follow_up_threshold')).toBe('3');
  });
});
