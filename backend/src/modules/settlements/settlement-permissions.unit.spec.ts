/** Roles for finance actions (G17, D7, E1). */
import { feature } from '../../test-support/feature';

const perms = () => feature<any>('modules/settlements/settlement-permissions');

const ALL_ROLES = [
  'super_admin',
  'wh_manager',
  'wh_operator',
  'finance',
  'viewer',
  'inventory_controller',
  'client_admin',
  'client_staff',
];

describe('G17 who can manage, settle and reverse settlements', () => {
  it('only super_admin and finance can create, issue, settle and reverse', () => {
    const allowed = ALL_ROLES.filter((r) => perms().canManageSettlements(r));
    expect(allowed.sort()).toEqual(['finance', 'super_admin']);
  });

  it('warehouse managers and viewers may read settlements but not change them', () => {
    expect(perms().canReadSettlements('wh_manager')).toBe(true);
    expect(perms().canReadSettlements('viewer')).toBe(true);
    expect(perms().canManageSettlements('wh_manager')).toBe(false);
  });

  it('client roles can never use the admin settlement actions', () => {
    expect(perms().canReadSettlements('client_admin')).toBe(false);
    expect(perms().canManageSettlements('client_admin')).toBe(false);
  });
});

describe('D7 manual carrier-cost correction', () => {
  it('only super_admin and finance can correct a carrier cost', () => {
    const allowed = ALL_ROLES.filter((r) => perms().canCorrectCarrierCost(r));
    expect(allowed.sort()).toEqual(['finance', 'super_admin']);
  });
});

describe('E1 who can mark COD available', () => {
  it('internal staff who handle COD today, plus finance; never clients or viewers', () => {
    const p = perms();
    for (const r of ['super_admin', 'wh_manager', 'finance']) expect(p.canChangeCodStatus(r)).toBe(true);
    for (const r of ['viewer', 'client_admin', 'client_staff']) expect(p.canChangeCodStatus(r)).toBe(false);
  });
});
