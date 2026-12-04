import { MovementType, UserRole } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  buildLedgerListSqlContext,
  expandMovementFilter,
} from './ledger-list.query';
import {
  PRIMARY_LEDGER_MOVEMENTS,
  toLedgerDisplayMovement,
} from './ledger-mapper';

const superAdmin: AuthPrincipal = {
  id: 'admin-1',
  role: UserRole.super_admin,
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
};

const companyAccess = {
  requireReadTenantScope: jest.fn(() => undefined),
} as unknown as CompanyAccessService;

describe('M1-04 Inventory Stock Movement — Adjustment & OMS differentiation', () => {
  it('includes adjustment_positive and adjustment_negative in PRIMARY_LEDGER_MOVEMENTS', () => {
    expect(PRIMARY_LEDGER_MOVEMENTS).toContain(MovementType.adjustment_positive);
    expect(PRIMARY_LEDGER_MOVEMENTS).toContain(MovementType.adjustment_negative);
  });

  it('maps outbound_pick to "oms" when linked to an OMS order and "outbound" otherwise', () => {
    expect(toLedgerDisplayMovement(MovementType.outbound_pick, true)).toBe('oms');
    expect(toLedgerDisplayMovement(MovementType.outbound_pick, false)).toBe('outbound');
    expect(toLedgerDisplayMovement(MovementType.adjustment_positive)).toBe('adjustment');
    expect(toLedgerDisplayMovement(MovementType.adjustment_negative)).toBe('adjustment');
    expect(toLedgerDisplayMovement(MovementType.putaway)).toBe('transfer');
    expect(PRIMARY_LEDGER_MOVEMENTS).not.toContain(MovementType.putaway);
  });

  it('expands oms and adjustment movement filters accurately', () => {
    expect(expandMovementFilter('oms', false)).toEqual([MovementType.outbound_pick]);
    expect(expandMovementFilter('outbound', false)).toEqual([MovementType.outbound_pick]);
    expect(expandMovementFilter('adjustment', false)).toEqual([
      MovementType.adjustment_positive,
      MovementType.adjustment_negative,
    ]);
  });

  it('adds oms.id IS NOT NULL for movementType=oms and oms.id IS NULL for movementType=outbound', async () => {
    const omsCtx = await buildLedgerListSqlContext(
      {} as PrismaService,
      companyAccess,
      superAdmin,
      { movementType: 'oms', limit: 20, offset: 0 },
    );
    const omsSql = `${omsCtx.joins.strings.join(' ')} ${omsCtx.where.strings.join(' ')}`;
    expect(omsSql).toContain('LEFT JOIN oms_orders oms');
    expect(omsSql).toContain('oms.id IS NOT NULL');

    const outboundCtx = await buildLedgerListSqlContext(
      {} as PrismaService,
      companyAccess,
      superAdmin,
      { movementType: 'outbound', limit: 20, offset: 0 },
    );
    const outSql = `${outboundCtx.joins.strings.join(' ')} ${outboundCtx.where.strings.join(' ')}`;
    expect(outSql).toContain('LEFT JOIN oms_orders oms');
    expect(outSql).toContain('oms.id IS NULL');
  });
});
