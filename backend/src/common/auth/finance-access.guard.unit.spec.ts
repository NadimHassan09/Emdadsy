import { ForbiddenException } from '@nestjs/common';

import { FinanceAccessGuard } from './finance-access.guard';

const ctx = (role: string, method: string) =>
  ({ switchToHttp: () => ({ getRequest: () => ({ user: { role }, method }) }) }) as any;

describe('FinanceAccessGuard', () => {
  const g = new FinanceAccessGuard();
  it.each(['super_admin', 'wh_manager', 'finance', 'viewer'])('%s may read', (r) => {
    expect(g.canActivate(ctx(r, 'GET'))).toBe(true);
  });
  it.each(['wh_operator', 'inventory_controller', 'client_admin', 'client_staff'])('%s cannot read', (r) => {
    expect(() => g.canActivate(ctx(r, 'GET'))).toThrow(ForbiddenException);
  });
  it.each(['finance', 'viewer', 'wh_operator'])('%s cannot write', (r) => {
    expect(() => g.canActivate(ctx(r, 'POST'))).toThrow(ForbiddenException);
    expect(() => g.canActivate(ctx(r, 'PUT'))).toThrow(ForbiddenException);
  });
  it('managers may write', () => {
    expect(g.canActivate(ctx('wh_manager', 'POST'))).toBe(true);
  });
});
