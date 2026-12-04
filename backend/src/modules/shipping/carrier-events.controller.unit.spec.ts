/** Milestone 6 checklist row 10 (D-098): every staff user reads carrier events; only admins switch or review. */
import { GUARDS_METADATA } from '@nestjs/common/constants';

import { AuthGroup } from '../../common/auth/auth-groups';
import { InternalAdminGuard } from '../../common/auth/internal-admin.guard';
import { ROLES_KEY } from '../../common/auth/roles.decorator';
import { CarrierEventsController } from './carrier-events.controller';

const guardsOf = (target: object): unknown[] => Reflect.getMetadata(GUARDS_METADATA, target) ?? [];

describe('CarrierEventsController access', () => {
  it('FIN-0209 finance and operator users can read the carrier events of an order', () => {
    expect(guardsOf(CarrierEventsController)).not.toContain(InternalAdminGuard);
    expect(guardsOf(CarrierEventsController.prototype.list)).not.toContain(InternalAdminGuard);
    expect(Reflect.getMetadata(ROLES_KEY, CarrierEventsController)).toEqual([AuthGroup.ADMIN, AuthGroup.OPERATOR]);
  });

  it('FIN-0209 the carrier-updates switch and Mark as reviewed stay super admin / warehouse manager only', () => {
    expect(guardsOf(CarrierEventsController.prototype.setUpdates)).toContain(InternalAdminGuard);
    expect(guardsOf(CarrierEventsController.prototype.review)).toContain(InternalAdminGuard);
  });
});
