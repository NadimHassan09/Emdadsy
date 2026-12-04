/** Milestone 10 part A: settlements in the admin app (menu behind the switch, actions per status, sign, reasons). */
import { describe, expect, it } from 'vitest';

import { canAccessPath, navItemsForRole } from './rbac';
import { adminOwesText, reasonProblem, settlementActions, signedAmountProblem } from './settlements';

const ROLES = ['super_admin', 'wh_manager', 'finance', 'viewer', 'wh_operator', 'inventory_controller'];
const hasSettlementsMenu = (role: string, on: boolean) =>
  navItemsForRole(role, { settlementsEnabled: on }).some((i) => i.to === '/finance/settlements');

describe('FIN-0212 the Settlements menu follows the go-live switch', () => {
  it('FIN-0212 hidden for everyone while the switch is off', () => {
    for (const role of ROLES) expect(hasSettlementsMenu(role, false)).toBe(false);
    expect(navItemsForRole('super_admin').some((i) => i.to === '/finance/settlements')).toBe(false);
  });

  it('FIN-0212 shown to finance readers only while the switch is on', () => {
    expect(ROLES.filter((r) => hasSettlementsMenu(r, true))).toEqual(['super_admin', 'wh_manager', 'finance', 'viewer']);
    expect(canAccessPath('viewer', '/finance/settlements/abc')).toBe(true);
    expect(canAccessPath('wh_operator', '/finance/settlements')).toBe(false);
  });

  it('FIN-0212 the Finance menu item is not active on the settlements pages', () => {
    // Milestone 13 (D-121): the old Finance item exists only with the kill switch off.
    const finance = navItemsForRole('finance', { settlementsEnabled: false }).find((i) => i.to === '/finance/overview');
    expect(finance?.match('/finance/settlements')).toBe(false);
    expect(finance?.match('/finance/cod')).toBe(true);
    expect(navItemsForRole('finance', { settlementsEnabled: true }).some((i) => i.to === '/finance/overview')).toBe(false);
  });
});

describe('FIN-0098 actions per status', () => {
  it('FIN-0098 Draft: edit, issue, cancel; Issued: edit with reason, settle, cancel; Settled/Cancelled: nothing', () => {
    expect(settlementActions('draft')).toEqual({ editLines: true, issue: true, settle: false, cancel: true, reasonRequired: false });
    expect(settlementActions('issued')).toEqual({ editLines: true, issue: false, settle: true, cancel: true, reasonRequired: true });
    for (const s of ['settled', 'cancelled'] as const) {
      expect(settlementActions(s)).toEqual({ editLines: false, issue: false, settle: false, cancel: false, reasonRequired: false });
    }
  });

  it('FIN-0102 a reason is optional on a Draft and required on an Issued settlement', () => {
    expect(reasonProblem('', false, false)).toBeNull();
    expect(reasonProblem('ab', false, false)).not.toBeNull();
    expect(reasonProblem('', true, false)).not.toBeNull();
    expect(reasonProblem('late fix', true, false)).toBeNull();
  });
});

describe('FIN-0097 and FIN-0096 sign and amounts', () => {
  it('FIN-0097 the admin reads who owes whom from the admin amount', () => {
    expect(adminOwesText('-40.00', 'emdad_owes_client', false)).toBe('Emdad owes the client $40.00');
    expect(adminOwesText('15.00', 'client_owes_emdad', false)).toBe('Client owes Emdad $15.00');
    expect(adminOwesText('0.00', 'even', false)).toBe('Nothing owed');
  });

  it('FIN-0096 a custom amount is signed, at most 2 decimals and never 0', () => {
    expect(signedAmountProblem('12.50', false)).toBeNull();
    expect(signedAmountProblem('-12.5', false)).toBeNull();
    expect(signedAmountProblem('0', false)).not.toBeNull();
    expect(signedAmountProblem('1.234', false)).not.toBeNull();
    expect(signedAmountProblem('abc', false)).not.toBeNull();
  });
});
