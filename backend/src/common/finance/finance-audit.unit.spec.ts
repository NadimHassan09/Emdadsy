import { FINANCE_AUDIT_ACTIONS, buildFinanceAuditRow } from './finance-audit';

const staff = { id: '11111111-1111-4111-8111-111111111111', email: 'f@emdad.example', role: 'finance' as const };
const base = {
  resourceType: 'cod_record',
  resourceId: '22222222-2222-4222-8222-222222222222',
  companyId: '33333333-3333-4333-8333-333333333333',
};

describe('FIN-0006 finance audit pattern', () => {
  it('FIN-0006 a row keeps who, why, before and after', () => {
    const row = buildFinanceAuditRow(staff, {
      ...base,
      action: FINANCE_AUDIT_ACTIONS.COD_ADJUSTED,
      reason: ' wrong amount ',
      before: { balance: '10.00' },
      after: { balance: '8.00' },
    });
    expect(row).toMatchObject({
      actorId: staff.id,
      actorRole: 'finance',
      action: 'finance.cod.adjusted',
      previousState: { balance: '10.00' },
      newState: { balance: '8.00', reason: 'wrong amount' },
    });
  });
  it('FIN-0006 a manual correction without a reason is refused', () => {
    expect(() =>
      buildFinanceAuditRow(staff, { ...base, action: FINANCE_AUDIT_ACTIONS.COD_ADJUSTED, before: {}, after: {} }),
    ).toThrow(/needs a reason/);
  });
  it('FIN-0006 a row without before and after is refused', () => {
    expect(() =>
      buildFinanceAuditRow(staff, { ...base, action: FINANCE_AUDIT_ACTIONS.COD_STATUS_CHANGED, before: null, after: null }),
    ).toThrow(/before or after/);
  });
  it('FIN-0006 system changes are recorded with a system actor', () => {
    const row = buildFinanceAuditRow(
      { system: 'carrier-webhook' },
      { ...base, action: FINANCE_AUDIT_ACTIONS.COD_STATUS_CHANGED, before: { status: 'pending' }, after: { status: 'returned' } },
    );
    expect(row).toMatchObject({ actorId: null, actorRole: 'system', actorName: 'carrier-webhook' });
  });
});
