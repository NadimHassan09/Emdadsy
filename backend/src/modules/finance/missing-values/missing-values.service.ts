import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { Prisma, UserRole, UserStatus } from '@prisma/client';

import { readCompanyIdCatalogFilter } from '../../../common/auth/company-read-scope';
import { AuthPrincipal } from '../../../common/auth/current-user.types';
import { FINANCE_LEVEL_ROLES, assertFinanceLevel } from '../../../common/auth/finance-level.guard';
import { CompanyAccessService } from '../../../common/company-access/company-access.service';
import { FINANCE_AUDIT_ACTIONS, recordFinanceAudit } from '../../../common/finance/finance-audit';
import { missingReasonText } from '../../../common/finance/missing-reasons';
import { canSeeDollars } from '../../../common/money/money-settings';
import { assertMaySetDollarFee } from '../../../common/money/request-currency';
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
  /** Why it is missing (for example a shipping fee skip reason, FIN-0031). */
  reason?: string | null;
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
    select: { id: true, reason: true },
  });
  if (open) {
    // Same open marker; keep the latest reason (the value may now be missing for another cause).
    if (input.reason !== undefined && (input.reason ?? null) !== open.reason) {
      await tx.financeMissingValue.update({ where: { id: open.id }, data: { reason: input.reason ?? null } });
    }
    return { id: open.id, created: false };
  }

  const marker = await tx.financeMissingValue.create({
    data: {
      companyId: input.companyId,
      entityType: input.entityType,
      entityId: input.entityId,
      entityLabel: input.entityLabel ?? null,
      field: input.field,
      reason: input.reason ?? null,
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
    // FIN-0031: plain words, never codes (the field's label and why it is missing).
    const label = getMissingValueField(input.entityType, input.field)?.label.en ?? input.field;
    const why = missingReasonText(input.field, input.reason) ?? input.reason;
    await tx.notification.createMany({
      data: staff.map((u) => ({
        userId: u.id,
        type: MISSING_VALUE_NOTIFICATION_TYPE,
        title: 'Financial value missing',
        body: `${what}: ${label} was missing${why ? ` (${why})` : ''}; ${
          input.defaultValue == null ? 'no value was used' : 'a default was used'
        }. Correct it in Finance > Needs attention.`,
        referenceType: 'finance_missing_value',
        referenceId: marker.id,
      })),
    });
  }
  return { id: marker.id, created: true };
}

/** Closes the open marker of a value that was just entered on its own record (no-op if none). */
export async function resolveOpenMissingValue(
  tx: Prisma.TransactionClient,
  input: { entityType: string; entityId: string; field: string; value: string; userId: string | null },
): Promise<boolean> {
  const res = await tx.financeMissingValue.updateMany({
    where: { entityType: input.entityType, entityId: input.entityId, field: input.field, status: 'open' },
    data: { status: 'resolved', correctedValue: input.value, resolvedAt: new Date(), resolvedBy: input.userId },
  });
  return res.count > 0;
}

export const PRODUCT_MEASUREMENTS_FIELD = 'measurements';
export const PRODUCT_MEASUREMENT_NOTIFICATION_TYPE = 'product_needs_measuring';
/** Warehouse staff who measure products (and admins). */
const MEASURING_ROLES: UserRole[] = [UserRole.super_admin, UserRole.wh_manager, UserRole.wh_operator];

/**
 * FIN-0011 / FIN-0009: lists for measuring every active product that has been received on a
 * completed inbound order (only `inboundOrderId` when given) but has no weight, length, width or
 * height yet. One open marker per product, however often it runs; one notification per run to
 * warehouse staff. Runs when an inbound order is completed and when the app starts.
 */
export async function flagUnmeasuredProducts(
  db: Prisma.TransactionClient | PrismaService,
  opts: { inboundOrderId?: string } = {},
): Promise<number> {
  const onlyOrder = opts.inboundOrderId
    ? Prisma.sql`AND o.id = ${opts.inboundOrderId}::uuid`
    : Prisma.empty;
  const inserted = await db.$executeRaw`
    INSERT INTO finance_missing_values (company_id, entity_type, entity_id, entity_label, field, default_value)
    SELECT p.company_id, 'product', p.id, LEFT(p.sku, 120), ${PRODUCT_MEASUREMENTS_FIELD}, NULL
    FROM products p
    WHERE p.status = 'active'
      AND (COALESCE(p.weight_kg, 0) <= 0 OR COALESCE(p.length_cm, 0) <= 0
           OR COALESCE(p.width_cm, 0) <= 0 OR COALESCE(p.height_cm, 0) <= 0)
      AND EXISTS (
        SELECT 1 FROM inbound_order_lines l
        JOIN inbound_orders o ON o.id = l.inbound_order_id
        WHERE l.product_id = p.id AND o.status = 'completed' ${onlyOrder}
      )
      AND NOT EXISTS (
        SELECT 1 FROM finance_missing_values m
        WHERE m.entity_type = 'product' AND m.entity_id = p.id
          AND m.field = ${PRODUCT_MEASUREMENTS_FIELD} AND m.status = 'open'
      )`;
  if (inserted > 0) {
    const staff = await db.user.findMany({
      where: { status: UserStatus.active, role: { in: MEASURING_ROLES } },
      select: { id: true },
    });
    if (staff.length) {
      await db.notification.createMany({
        data: staff.map((u) => ({
          userId: u.id,
          type: PRODUCT_MEASUREMENT_NOTIFICATION_TYPE,
          title: 'Products to measure',
          body: `${inserted} received product(s) have no weight and dimensions. Measure them and enter them on the product (Finance > Needs attention). They cannot be ordered until then.`,
          referenceType: 'finance_missing_value',
        })),
      });
    }
  }
  return inserted;
}

export const PLAN_RATES_ENTITY = 'billing_plan';
export const PLAN_RATES_FIELD = 'fee_rules';
export const PLAN_RATES_REASON = 'no_m8_rates';

/**
 * D-030 (Milestone 8): an active plan created before Milestone 8 has no order fee rules, so its
 * orders would be charged nothing. Each such plan is listed once in Needs attention (one open
 * marker per plan, however often it runs) and finance writers get one notification per run.
 * Saving the plan's rates closes the marker (writePlanRules). Runs when the app starts.
 */
export async function flagPlansWithoutRates(
  db: Prisma.TransactionClient | PrismaService,
  opts: { planId?: string } = {},
): Promise<number> {
  const onlyPlan = opts.planId ? Prisma.sql`AND p.id = ${opts.planId}::uuid` : Prisma.empty;
  const inserted = await db.$executeRaw`
    INSERT INTO finance_missing_values (company_id, entity_type, entity_id, entity_label, field, reason, default_value)
    SELECT p.company_id, ${PLAN_RATES_ENTITY}, p.id, LEFT(c.name, 120), ${PLAN_RATES_FIELD}, ${PLAN_RATES_REASON}, '0'
    FROM billing_plans p
    JOIN companies c ON c.id = p.company_id
    WHERE p.active = true ${onlyPlan}
      AND NOT EXISTS (SELECT 1 FROM billing_plan_fee_rules r WHERE r.billing_plan_id = p.id)
      AND NOT EXISTS (
        SELECT 1 FROM finance_missing_values m
        WHERE m.entity_type = ${PLAN_RATES_ENTITY} AND m.entity_id = p.id
          AND m.field = ${PLAN_RATES_FIELD} AND m.status = 'open'
      )`;
  if (inserted > 0) {
    const staff = await db.user.findMany({
      where: { status: UserStatus.active, role: { in: [...FINANCE_LEVEL_ROLES.write] } },
      select: { id: true },
    });
    if (staff.length) {
      await db.notification.createMany({
        data: staff.map((u) => ({
          userId: u.id,
          type: MISSING_VALUE_NOTIFICATION_TYPE,
          title: 'Financial value missing',
          body: `${inserted} billing plan(s) from before the new billing model have no order fee rates; their orders are charged 0 until the rates are entered. Open Finance > Needs attention and edit each plan.`,
          referenceType: 'finance_missing_value',
        })),
      });
    }
  }
  return inserted;
}

/** D-164: the rows that hold a dollar price or cost of a lira order, when this person may not see dollars there. */
async function dollarsOfLiraOrders(
  tx: Prisma.TransactionClient,
  user: AuthPrincipal,
  rows: Array<{ id: string; entityType: string; entityId: string }>,
): Promise<Set<string>> {
  if (canSeeDollars(user)) return new Set();
  const ofOrders = rows.filter((r) => r.entityType === 'oms_order');
  if (!ofOrders.length) return new Set();
  const lira = await tx.omsOrder.findMany({
    where: { id: { in: ofOrders.map((r) => r.entityId) }, currency: 'SYP_NEW' },
    select: { id: true },
  });
  const ids = new Set(lira.map((o) => o.id));
  return new Set(ofOrders.filter((r) => ids.has(r.entityId)).map((r) => r.id));
}

@Injectable()
export class MissingValuesService implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
  ) {}

  private readonly logger = new Logger(MissingValuesService.name);

  /** FIN-0011: products already received but never measured show up in Needs attention. */
  async onApplicationBootstrap(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      const n = await flagUnmeasuredProducts(this.prisma);
      if (n > 0) this.logger.log(`Listed ${n} received product(s) to measure.`);
    } catch (err) {
      this.logger.warn(`Could not list products to measure: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      const n = await flagPlansWithoutRates(this.prisma);
      if (n > 0) this.logger.log(`Listed ${n} billing plan(s) without order fee rates.`);
    } catch (err) {
      this.logger.warn(`Could not list plans without rates: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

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
      const hidden = await dollarsOfLiraOrders(tx, user, rows);
      const items = rows.map((r) => ({
        ...r,
        ...(hidden.has(r.id) ? { defaultValue: null, correctedValue: null, dollarsHidden: true } : {}),
        correctable: !hidden.has(r.id) && Boolean(getMissingValueField(r.entityType, r.field)?.apply),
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
        if (!def?.apply || !def.validate) {
          throw new BadRequestException(
            `"${m.field}" cannot be corrected here yet. / لا يمكن تصحيح "${m.field}" هنا بعد.`,
          );
        }
        const problem = def.validate(value);
        if (problem) throw new BadRequestException(problem);
      }
      if ((await dollarsOfLiraOrders(tx, user, markers)).size) assertMaySetDollarFee('SYP_NEW', user);

      const now = new Date();
      for (const m of markers) {
        await getMissingValueField(m.entityType, m.field)!.apply!(tx, m, value, { user, reason: dto.reason });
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
