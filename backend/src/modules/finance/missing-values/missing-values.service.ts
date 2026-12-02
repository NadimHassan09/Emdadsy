import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';

import { readCompanyIdCatalogFilter } from '../../../common/auth/company-read-scope';
import { AuthPrincipal } from '../../../common/auth/current-user.types';
import { FINANCE_LEVEL_ROLES, assertFinanceLevel } from '../../../common/auth/finance-level.guard';
import { CompanyAccessService } from '../../../common/company-access/company-access.service';
import { FINANCE_AUDIT_ACTIONS, recordFinanceAudit } from '../../../common/finance/finance-audit';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { withTenantRls } from '../../../common/prisma/tenant-rls';
import { getMissingValueField, listMissingValueFields } from './missing-value-fields';
import './registered-fields';
import { BulkCorrectMissingValuesDto, ListMissingValuesQueryDto } from './missing-values.dto';

export const MISSING_VALUE_NOTIFICATION_TYPE = 'finance_missing_value';

export type FlagMissingValueInput = {
  companyId: string;
  entityType: string;
  entityId: string;
  entityLabel?: string | null;
  field: string;
  /** The safe default that was used instead (recorded, never presented as a real value). */
  defaultValue: string | null;
};

/**
 * FIN-0009 (D-009): when a financial value is missing the caller uses a safe default and flags it
 * here. The flag is a marker row plus an in-app notification for finance staff; staff then find it
 * in the "Needs attention" list and correct one or many at once.
 */
export async function flagMissingValue(
  tx: Prisma.TransactionClient,
  input: FlagMissingValueInput,
): Promise<{ id: string; created: boolean }> {
  const open = await tx.financeMissingValue.findFirst({
    where: { entityType: input.entityType, entityId: input.entityId, field: input.field, status: 'open' },
    select: { id: true },
  });
  if (open) return { id: open.id, created: false };

  const marker = await tx.financeMissingValue.create({
    data: {
      companyId: input.companyId,
      entityType: input.entityType,
      entityId: input.entityId,
      entityLabel: input.entityLabel ?? null,
      field: input.field,
      defaultValue: input.defaultValue,
    },
    select: { id: true },
  });

  const staff = await tx.user.findMany({
    where: { status: UserStatus.active, role: { in: [...FINANCE_LEVEL_ROLES.write] } },
    select: { id: true },
  });
  if (staff.length) {
    const what = input.entityLabel ?? input.entityId.slice(0, 8);
    await tx.notification.createMany({
      data: staff.map((u) => ({
        userId: u.id,
        type: MISSING_VALUE_NOTIFICATION_TYPE,
        title: 'Financial value missing',
        body: `${what}: ${input.field} was missing; a default was used. Correct it in Finance > Needs attention.`,
        referenceType: 'finance_missing_value',
        referenceId: marker.id,
      })),
    });
  }
  return { id: marker.id, created: true };
}

@Injectable()
export class MissingValuesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
  ) {}

  fields() {
    return listMissingValueFields();
  }

  async list(user: AuthPrincipal, query: ListMissingValuesQueryDto) {
    assertFinanceLevel(user, 'write');
    const companyId = readCompanyIdCatalogFilter(this.companyAccess, user, query.companyId);
    const status = query.status ?? 'open';
    const base: Prisma.FinanceMissingValueWhereInput = {
      ...(companyId ? { companyId } : {}),
      ...(query.field ? { field: query.field } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
    };
    const where = status === 'all' ? base : { ...base, status };
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;

    return withTenantRls(this.prisma, user, async (tx) => {
      const [rows, total, groups] = await Promise.all([
        tx.financeMissingValue.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take: limit,
          skip: offset,
          include: { company: { select: { id: true, name: true } } },
        }),
        tx.financeMissingValue.count({ where }),
        tx.financeMissingValue.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      ]);
      const counts = { all: 0, open: 0, resolved: 0 };
      for (const g of groups) {
        counts[g.status as 'open' | 'resolved'] = g._count._all;
        counts.all += g._count._all;
      }
      const items = rows.map((r) => ({
        ...r,
        correctable: Boolean(getMissingValueField(r.entityType, r.field)),
      }));
      return { items, total, limit, offset, counts };
    });
  }

  /** Applies one value to every selected open marker, all or nothing, with an audit row each. */
  async bulkCorrect(user: AuthPrincipal, dto: BulkCorrectMissingValuesDto) {
    assertFinanceLevel(user, 'write');
    const ids = [...new Set(dto.ids)];
    const value = dto.value.trim();

    return withTenantRls(this.prisma, user, async (tx) => {
      const markers = await tx.financeMissingValue.findMany({ where: { id: { in: ids } } });
      if (markers.length !== ids.length) throw new NotFoundException('Some selected values were not found.');
      for (const m of markers) this.companyAccess.assertCompanyAccess(user, m.companyId);
      if (markers.some((m) => m.status !== 'open')) {
        throw new BadRequestException('Some selected values are already corrected. / بعض القيم مصححة مسبقاً.');
      }
      for (const m of markers) {
        const def = getMissingValueField(m.entityType, m.field);
        if (!def) {
          throw new BadRequestException(
            `"${m.field}" cannot be corrected here yet. / لا يمكن تصحيح "${m.field}" هنا بعد.`,
          );
        }
        const problem = def.validate(value);
        if (problem) throw new BadRequestException(problem);
      }

      const now = new Date();
      for (const m of markers) {
        await getMissingValueField(m.entityType, m.field)!.apply(tx, m, value);
        await tx.financeMissingValue.update({
          where: { id: m.id },
          data: { status: 'resolved', correctedValue: value, resolvedAt: now, resolvedBy: user.id },
        });
        await recordFinanceAudit(tx, user, {
          action: FINANCE_AUDIT_ACTIONS.MISSING_VALUE_CORRECTED,
          resourceType: m.entityType,
          resourceId: m.entityId,
          companyId: m.companyId,
          reason: dto.reason,
          before: { field: m.field, value: m.defaultValue, wasMissing: true },
          after: { field: m.field, value },
        });
      }
      return { updated: markers.length };
    });
  }
}
