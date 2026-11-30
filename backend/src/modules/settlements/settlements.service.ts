import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SettlementStatus } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ShippingFxService } from '../shipping/shipping-fx.service';
import { carrierCostInUsd, FxRate } from './carrier-cost-usd';
import {
  applyOverrides,
  buildSettlementLines,
  BuiltLine,
  currentFingerprints,
  lineCreateData,
  refreshSettlementTotals,
  writeDraft,
} from './settlement-builder';
import { assertAllowed, canManageSettlements, canReadSettlements } from './settlement-permissions';
import {
  cents,
  FLAG_CHANGED_SINCE_DRAFT,
  FLAG_MISSING_SHIPPING_FEE,
  issueBlockers,
  resolveNegativeHandling,
  shippingMarginStatus,
  summarize,
} from './settlement-rules';

type Tx = Prisma.TransactionClient;

const LINE_INCLUDE = { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] };
const EDITABLE_FIELDS = ['codFee', 'fulfillmentFee', 'shippingFee'] as const;
type EditableField = (typeof EDITABLE_FIELDS)[number];

type LineRow = Prisma.SettlementLineGetPayload<object>;
type SettlementRow = Prisma.SettlementGetPayload<{ include: { lines: true; company: { select: { name: true } } } }>;

const money = (v: Prisma.Decimal | null | undefined) => (v == null ? null : v.toFixed(2));

function requireText(value: string | null | undefined, message: string): string {
  const t = (value ?? '').trim();
  if (!t) throw new BadRequestException(message);
  return t;
}

/** The finance cutover: orders dispatched before it had their fees billed in legacy invoices. */
export function financeCutover(): Date {
  const raw = process.env.FINANCE_CUTOVER_AT?.trim();
  const at = raw ? new Date(raw) : null;
  if (!at || Number.isNaN(at.getTime())) {
    throw new BadRequestException(
      'Settlements are not configured: set FINANCE_CUTOVER_AT (the date the new finance rules start) in the backend environment.',
    );
  }
  return at;
}

/**
 * Client settlements: Draft -> Issued -> Settled (or Cancelled). Super Admin and Finance change
 * them; reads also for warehouse managers and viewers. Every action is recorded with who and why.
 */
@Injectable()
export class SettlementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
    private readonly fx: ShippingFxService,
  ) {}

  // ---------------------------------------------------------------------------------------------
  // Reads

  async list(user: AuthPrincipal, query: { companyId?: string; status?: string; limit?: number; offset?: number } = {}) {
    this.assertRead(user);
    const where: Prisma.SettlementWhereInput = {};
    if (query.companyId) {
      this.companyAccess.assertCompanyAccess(user, query.companyId);
      where.companyId = query.companyId;
    } else if (user.tenantScope === 'restricted') {
      where.companyId = { in: user.authorizedCompanyIds };
    }
    if (query.status) where.status = query.status as SettlementStatus;
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const [items, total] = await Promise.all([
      this.prisma.settlement.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: query.offset ?? 0,
        include: { company: { select: { name: true } } },
      }),
      this.prisma.settlement.count({ where }),
    ]);
    return {
      items: items.map((s) => ({
        id: s.id,
        number: s.number,
        status: s.status,
        companyId: s.companyId,
        companyName: s.company.name,
        summary: s.summary,
        net: s.net.toFixed(2),
        negativeHandling: s.negativeHandling,
        reference: s.reference,
        createdAt: s.createdAt,
        issuedAt: s.issuedAt,
        settledAt: s.settledAt,
        cancelledAt: s.cancelledAt,
      })),
      total,
      limit,
      offset: query.offset ?? 0,
    };
  }

  async get(user: AuthPrincipal, id: string) {
    this.assertRead(user);
    const s = await this.load(this.prisma, id);
    this.companyAccess.assertCompanyAccess(user, s.companyId);
    return this.detail(s, { admin: true });
  }

  /** Detail as stored, without user checks: the client service calls this after its own checks. */
  async detailForClient(companyId: string, id: string) {
    const s = await this.prisma.settlement.findFirst({
      where: { id, companyId },
      include: { lines: LINE_INCLUDE, company: { select: { name: true } } },
    });
    if (!s) return null;
    return this.detail(s, { admin: false });
  }

  /** What a new settlement would contain now, without saving anything. */
  async preview(user: AuthPrincipal, input: { companyId: string }) {
    this.assertRead(user);
    this.companyAccess.assertCompanyAccess(user, input.companyId);
    const built = await buildSettlementLines(this.prisma as unknown as Tx, input.companyId, { cutoverAt: financeCutover() });
    return {
      companyId: input.companyId,
      lines: built.lines,
      summary: summarize(built.lines),
      needsAttention: built.attention,
    };
  }

  async dashboard(user: AuthPrincipal, input: { companyId?: string } = {}) {
    this.assertRead(user);
    let companyIds: string[] | null = null;
    if (input.companyId) {
      this.companyAccess.assertCompanyAccess(user, input.companyId);
      companyIds = [input.companyId];
    } else if (user.tenantScope === 'restricted') {
      companyIds = user.authorizedCompanyIds;
    }
    const scope = companyIds ? Prisma.sql`AND c.company_id = ANY(${companyIds}::uuid[])` : Prisma.empty;
    const scopeS = companyIds ? Prisma.sql`AND s.company_id = ANY(${companyIds}::uuid[])` : Prisma.empty;
    const scopeI = companyIds ? Prisma.sql`AND i.company_id = ANY(${companyIds}::uuid[])` : Prisma.empty;

    // COD in USD: original + adjustments; pounds use the USD value fixed when the record was made.
    const codUsd = Prisma.sql`
      CASE WHEN upper(coalesce(c.currency, 'USD')) = 'USD'
           THEN c.original_amount + coalesce(adj.total, 0)
           ELSE c.account_amount * (c.original_amount + coalesce(adj.total, 0)) / nullif(c.original_amount, 0) END`;
    const [cod] = await this.prisma.$queryRaw<{ pending: Prisma.Decimal | null; available: Prisma.Decimal | null }[]>`
      SELECT
        sum(${codUsd}) FILTER (WHERE c.status = 'pending') AS pending,
        sum(${codUsd}) FILTER (
          WHERE c.status = 'available'
            AND NOT EXISTS (SELECT 1 FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id
                             WHERE l.oms_order_id = c.oms_order_id AND l.kind = 'oms' AND l.holds
                               AND s.status IN ('issued', 'settled'))
        ) AS available
      FROM cod_records c
      LEFT JOIN LATERAL (SELECT sum(a.amount) AS total FROM cod_adjustments a WHERE a.cod_record_id = c.id) adj ON true
      WHERE true ${scope}`;
    const [owed] = await this.prisma.$queryRaw<{
      to_clients: Prisma.Decimal | null;
      by_clients: Prisma.Decimal | null;
      drafts: bigint;
      issued: bigint;
      carried: Prisma.Decimal | null;
    }[]>`
      SELECT
        sum(s.net) FILTER (WHERE s.status = 'issued' AND s.net > 0) AS to_clients,
        -sum(s.net) FILTER (WHERE s.status = 'issued' AND s.net < 0) AS by_clients,
        count(*) FILTER (WHERE s.status = 'draft') AS drafts,
        count(*) FILTER (WHERE s.status = 'issued') AS issued,
        -sum(s.net) FILTER (
          WHERE s.status = 'settled' AND s.negative_handling = 'carry_forward'
            AND NOT EXISTS (SELECT 1 FROM settlement_lines l WHERE l.reference_settlement_id = s.id
                             AND l.kind = 'carry_forward' AND l.holds)
        ) AS carried
      FROM settlements s
      WHERE true ${scopeS}`;
    const [subs] = await this.prisma.$queryRaw<{ unpaid: Prisma.Decimal | null }[]>`
      SELECT sum(i.grand_total) AS unpaid
        FROM invoices i JOIN billing_cycles bc ON bc.id = i.billing_cycle_id
       WHERE i.invoice_source = 'cycle' AND i.status::text IN ('draft', 'unpaid', 'open', 'overdue')
         AND bc.ends_at <= now()
         AND NOT EXISTS (SELECT 1 FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id
                          WHERE l.invoice_id = i.id AND l.kind = 'subscription' AND l.holds
                            AND s.status IN ('issued', 'settled'))
         ${scopeI}`;
    const fmt = (v: Prisma.Decimal | null | undefined) => cents(v ?? 0).toFixed(2);
    return {
      currency: 'USD',
      codPending: fmt(cod?.pending),
      codAvailableUnsettled: fmt(cod?.available),
      owedToClients: fmt(owed?.to_clients),
      owedByClients: fmt(owed?.by_clients),
      carriedForwardOpen: fmt(owed?.carried),
      unpaidSubscriptions: fmt(subs?.unpaid),
      draftCount: Number(owed?.drafts ?? 0),
      issuedCount: Number(owed?.issued ?? 0),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Draft

  async createDraft(user: AuthPrincipal, input: { companyId: string; idempotencyKey?: string | null }) {
    this.assertManage(user, 'create settlements');
    this.companyAccess.assertCompanyAccess(user, input.companyId);
    const key = input.idempotencyKey?.trim() || null;
    if (key) {
      const existing = await this.prisma.settlement.findUnique({
        where: { companyId_idempotencyKey: { companyId: input.companyId, idempotencyKey: key } },
        select: { id: true },
      });
      if (existing) return this.get(user, existing.id);
    }
    const activePlan = await this.prisma.billingPlan.findFirst({
      where: { companyId: input.companyId, active: true },
      select: { id: true },
    });
    if (!activePlan) {
      throw new BadRequestException(
        "This client's billing plan is inactive. Activate or renew the plan before creating a settlement.",
      );
    }
    const cutoverAt = financeCutover();

    let id: string;
    try {
      id = await this.prisma.$transaction(
        async (tx) => {
          // One draft is built at a time per client; the unique indexes guard the rest.
          await tx.$queryRaw`SELECT 1 AS ok FROM (SELECT pg_advisory_xact_lock(hashtext(${`settlement:${input.companyId}`}))) AS l`;
          if (key) {
            const again = await tx.settlement.findUnique({
              where: { companyId_idempotencyKey: { companyId: input.companyId, idempotencyKey: key } },
              select: { id: true },
            });
            if (again) return again.id;
          }
          const built = await buildSettlementLines(tx, input.companyId, { cutoverAt });
          if (built.lines.length === 0) {
            throw new BadRequestException(
              built.attention.length > 0
                ? `Nothing to settle: no eligible orders, fees or corrections. ${built.attention.length} order(s) need attention first.`
                : 'Nothing to settle: no eligible orders, fees or corrections for this client.',
            );
          }
          return writeDraft(tx, input.companyId, built, {
            idempotencyKey: key,
            createdById: user.id,
            source: 'manual',
          });
        },
        { timeout: 120_000 },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(
          'Some of these items were just taken by another settlement (already in a draft). Refresh and try again.',
        );
      }
      throw err;
    }
    return this.get(user, id);
  }

  async excludeLine(user: AuthPrincipal, id: string, lineId: string) {
    this.assertManage(user, 'change settlements');
    await this.prisma.$transaction(async (tx) => {
      const s = await this.lockDraft(tx, user, id);
      const line = await this.lineOf(tx, s.id, lineId);
      await tx.settlementLine.delete({ where: { id: line.id } });
      await this.refreshTotals(tx, s.id);
      await this.event(tx, s.id, s.companyId, 'line_excluded', user, null, {
        lineId: line.id,
        kind: line.kind,
        orderNumber: line.orderNumber,
      });
    });
    return this.get(user, id);
  }

  async addCustomLine(
    user: AuthPrincipal,
    id: string,
    input: { title: string; description?: string | null; amount: number | string; reason: string },
  ) {
    this.assertManage(user, 'change settlements');
    await this.prisma.$transaction(async (tx) => {
      const s = await this.lockDraft(tx, user, id);
      const title = requireText(input.title, 'Enter a title for the line.');
      const reason = requireText(input.reason, 'Enter a reason for the custom line.');
      const amount = this.parseAmount(input.amount, { allowNegative: true });
      if (amount.isZero()) throw new BadRequestException('A custom line needs an amount other than 0.');
      await tx.settlementLine.create({
        data: {
          settlementId: s.id,
          companyId: s.companyId,
          kind: 'custom',
          title,
          description: input.description?.trim() || null,
          amount: amount.toFixed(2),
          net: amount.toFixed(2),
          reason,
        },
      });
      await this.refreshTotals(tx, s.id);
      await this.event(tx, s.id, s.companyId, 'custom_line_added', user, reason, { title, amount: amount.toFixed(2) });
    });
    return this.get(user, id);
  }

  async editLine(
    user: AuthPrincipal,
    id: string,
    lineId: string,
    input: { field: string; amount: number | string; reason: string },
  ) {
    this.assertManage(user, 'change settlements');
    await this.prisma.$transaction(async (tx) => {
      const s = await this.lockDraft(tx, user, id);
      const line = await this.lineOf(tx, s.id, lineId);
      if (!['oms', 'inbound', 'outbound'].includes(line.kind)) {
        throw new BadRequestException('Only order lines can be edited. Remove other lines and add a custom line instead.');
      }
      const field = input.field as EditableField;
      if (!EDITABLE_FIELDS.includes(field)) {
        throw new BadRequestException('Only the COD fee, the order fee and the shipping fee can be edited. COD is corrected on the COD page.');
      }
      const reason = requireText(input.reason, 'Enter a reason for changing the line.');
      const amount = this.parseAmount(input.amount, { allowNegative: false });
      const overrides = { ...((line.overrides as Record<string, string>) ?? {}), [field]: amount.toFixed(2) };
      const updated = applyOverrides(
        {
          cod: money(line.cod),
          codFee: money(line.codFee),
          fulfillmentFee: money(line.fulfillmentFee),
          shippingFee: money(line.shippingFee),
          net: line.net.toFixed(2),
          flags: line.flags,
        },
        overrides,
      );
      await tx.settlementLine.update({
        where: { id: line.id },
        data: {
          codFee: updated.codFee,
          fulfillmentFee: updated.fulfillmentFee,
          shippingFee: updated.shippingFee,
          net: updated.net,
          flags: updated.flags,
          overrides,
          reason,
        },
      });
      await this.refreshTotals(tx, s.id);
      await this.event(tx, s.id, s.companyId, 'line_edited', user, reason, {
        lineId: line.id,
        orderNumber: line.orderNumber,
        field,
        from: money(line[field]),
        to: amount.toFixed(2),
      });
    });
    return this.get(user, id);
  }

  /** Rebuilds one draft line from the order as it is now (after a change or a missing fee was fixed). */
  async refreshLine(user: AuthPrincipal, id: string, lineId: string) {
    this.assertManage(user, 'change settlements');
    const cutoverAt = financeCutover();
    await this.prisma.$transaction(
      async (tx) => {
        const s = await this.lockDraft(tx, user, id);
        const line = await this.lineOf(tx, s.id, lineId);
        if (!['oms', 'inbound', 'outbound', 'subscription', 'correction'].includes(line.kind)) {
          throw new BadRequestException('This line has no source to refresh.');
        }
        const built = await buildSettlementLines(tx, s.companyId, { cutoverAt, ignoreSettlementId: s.id });
        const fresh = built.lines.find(
          (l) =>
            l.kind === line.kind &&
            (l.omsOrderId ?? null) === line.omsOrderId &&
            (l.inboundOrderId ?? null) === line.inboundOrderId &&
            (l.outboundOrderId ?? null) === line.outboundOrderId &&
            (l.invoiceId ?? null) === line.invoiceId,
        );
        if (!fresh) {
          await tx.settlementLine.delete({ where: { id: line.id } });
          await this.event(tx, s.id, s.companyId, 'line_removed_on_refresh', user, null, {
            lineId: line.id,
            orderNumber: line.orderNumber,
          });
        } else {
          const overrides = (line.overrides as Record<string, string>) ?? {};
          const amounts = ['oms', 'inbound', 'outbound'].includes(fresh.kind)
            ? applyOverrides({ ...fresh, cod: fresh.cod ?? null }, overrides)
            : fresh;
          const data = this.lineData(s.id, s.companyId, { ...fresh, ...amounts });
          await tx.settlementLine.update({
            where: { id: line.id },
            data: { ...data, overrides, reason: line.reason ?? data.reason },
          });
          await this.event(tx, s.id, s.companyId, 'line_refreshed', user, null, { lineId: line.id, orderNumber: line.orderNumber });
        }
        await this.refreshTotals(tx, s.id);
      },
      { timeout: 120_000 },
    );
    return this.get(user, id);
  }

  async deleteDraft(user: AuthPrincipal, id: string) {
    this.assertManage(user, 'delete settlements');
    await this.prisma.$transaction(async (tx) => {
      const s = await this.lockDraft(tx, user, id);
      await this.event(tx, s.id, s.companyId, 'draft_deleted', user, null, { number: s.number });
      await tx.settlement.delete({ where: { id: s.id } });
    });
    return { deleted: true, id };
  }

  // ---------------------------------------------------------------------------------------------
  // Issue, settle, reverse, cancel

  async issue(user: AuthPrincipal, id: string) {
    this.assertManage(user, 'issue settlements');
    await this.prisma.$transaction(async (tx) => {
      const s = await this.lockDraft(tx, user, id);
      const lines = await tx.settlementLine.findMany({ where: { settlementId: s.id } });
      if (lines.length === 0) throw new BadRequestException('The settlement has no lines.');
      const changed = await this.changedLineIds(tx, lines);
      const blockers = issueBlockers(
        lines.map((l) => ({ flags: changed.has(l.id) ? [...l.flags, FLAG_CHANGED_SINCE_DRAFT] : l.flags })),
      );
      if (blockers.includes(FLAG_CHANGED_SINCE_DRAFT)) {
        throw new BadRequestException(
          `${changed.size} line(s) changed since the draft was built. Review them (refresh or remove) before issuing.`,
        );
      }
      if (blockers.includes(FLAG_MISSING_SHIPPING_FEE)) {
        const n = lines.filter((l) => l.flags.includes(FLAG_MISSING_SHIPPING_FEE)).length;
        throw new BadRequestException(
          `${n} order(s) have no Imdad shipping fee. Set the shipping fee (or edit the line with a reason) before issuing.`,
        );
      }
      await tx.settlement.update({
        where: { id: s.id },
        data: { status: 'issued', issuedAt: new Date(), issuedById: user.id },
      });
      await this.event(tx, s.id, s.companyId, 'issued', user, null, {});
    });
    return this.get(user, id);
  }

  async settle(
    user: AuthPrincipal,
    id: string,
    input: { reference: string; reason: string; negativeHandling?: string | null; idempotencyKey?: string | null },
  ) {
    this.assertManage(user, 'settle settlements');
    const reference = requireText(input.reference, 'Enter the payment reference (for example the transfer number).');
    const reason = requireText(input.reason, 'Enter a reason or note for settling.');
    await this.prisma.$transaction(async (tx) => {
      const s = await tx.settlement.findUnique({ where: { id }, select: { id: true, companyId: true, status: true, net: true, number: true } });
      if (!s) throw new NotFoundException('Settlement not found.');
      this.companyAccess.assertCompanyAccess(user, s.companyId);
      if (s.status === 'settled') throw new ConflictException(`${s.number} is already settled.`);
      if (s.status !== 'issued') throw new BadRequestException('Only an issued settlement can be settled.');
      let handling: string;
      try {
        handling = resolveNegativeHandling(s.net, input.negativeHandling ?? null);
      } catch (err) {
        throw new BadRequestException((err as Error).message);
      }
      const now = new Date();
      // Conditional update: of two people settling at once, exactly one wins.
      const won = await tx.settlement.updateMany({
        where: { id: s.id, status: 'issued' },
        data: {
          status: 'settled',
          settledAt: now,
          settledById: user.id,
          reference,
          settleReason: reason,
          negativeHandling: handling === 'none' ? null : handling,
        },
      });
      if (won.count !== 1) throw new ConflictException(`${s.number} was just settled by someone else.`);

      const lines = await tx.settlementLine.findMany({ where: { settlementId: s.id } });
      const codOrderIds = lines.filter((l) => l.kind === 'oms' && l.basis === 'cod' && l.omsOrderId).map((l) => l.omsOrderId!);
      if (codOrderIds.length > 0) {
        const paid = await tx.codRecord.updateMany({
          where: { omsOrderId: { in: codOrderIds }, status: 'available' },
          data: { status: 'paid_out', paidOutAt: now },
        });
        if (paid.count !== codOrderIds.length) {
          const stillAvailable = await tx.codRecord.findMany({
            where: { omsOrderId: { in: codOrderIds }, status: { not: 'paid_out' } },
            select: { omsOrder: { select: { orderNumber: true } }, status: true },
          });
          throw new ConflictException(
            `The COD of ${codOrderIds.length - paid.count} order(s) is no longer available (${stillAvailable
              .slice(0, 5)
              .map((r) => `${r.omsOrder.orderNumber}: ${r.status}`)
              .join(', ')}). Cancel this settlement and create a new one.`,
          );
        }
      }
      for (const line of lines.filter((l) => l.kind === 'subscription' && l.invoiceId)) {
        const inv = await tx.invoice.findUnique({ where: { id: line.invoiceId! }, select: { status: true, grandTotal: true } });
        if (!inv) continue;
        await tx.settlementLine.update({ where: { id: line.id }, data: { invoiceStatusBefore: inv.status } });
        await tx.invoice.update({
          where: { id: line.invoiceId! },
          data: { status: 'paid', settledAmount: inv.grandTotal, settledAt: now },
        });
      }
      await this.event(tx, s.id, s.companyId, 'settled', user, reason, {
        reference,
        negativeHandling: handling,
        net: s.net.toFixed(2),
        idempotencyKey: input.idempotencyKey ?? null,
      });
    });
    return this.get(user, id);
  }

  /** Back to Issued, only when no money was actually transferred. Otherwise use a correction. */
  async reverse(user: AuthPrincipal, id: string, input: { reason: string }) {
    this.assertManage(user, 'reverse settlements');
    await this.prisma.$transaction(async (tx) => {
      const s = await this.lock(tx, id);
      this.companyAccess.assertCompanyAccess(user, s.companyId);
      if (s.status !== 'settled') throw new BadRequestException('Only a settled settlement can be reversed.');
      const reason = requireText(input.reason, 'Enter a reason for reversing (confirm no money was transferred).');
      const usedBy = await tx.settlementLine.findFirst({
        where: {
          referenceSettlementId: s.id,
          holds: true,
          kind: { in: ['correction', 'carry_forward'] },
          settlementId: { not: s.id },
        },
        select: { settlement: { select: { number: true } } },
      });
      if (usedBy) {
        throw new BadRequestException(
          `${s.number} is already used by ${usedBy.settlement.number} (correction or carried amount). It cannot be reversed; add a correction instead.`,
        );
      }
      const lines = await tx.settlementLine.findMany({ where: { settlementId: s.id } });
      const codOrderIds = lines.filter((l) => l.kind === 'oms' && l.basis === 'cod' && l.omsOrderId).map((l) => l.omsOrderId!);
      if (codOrderIds.length > 0) {
        await tx.codRecord.updateMany({
          where: { omsOrderId: { in: codOrderIds }, status: 'paid_out' },
          data: { status: 'available', paidOutAt: null },
        });
      }
      for (const line of lines.filter((l) => l.kind === 'subscription' && l.invoiceId)) {
        await tx.invoice.update({
          where: { id: line.invoiceId! },
          data: {
            status: (line.invoiceStatusBefore ?? 'unpaid') as Prisma.InvoiceUpdateInput['status'],
            settledAmount: 0,
            settledAt: null,
          },
        });
      }
      await tx.settlement.update({
        where: { id: s.id },
        data: { status: 'issued', settledAt: null, settledById: null, reference: null, settleReason: null, negativeHandling: null },
      });
      await this.event(tx, s.id, s.companyId, 'reversed', user, reason, {});
    });
    return this.get(user, id);
  }

  /** An issued settlement that should not be paid: its items are free for a later settlement. */
  async cancel(user: AuthPrincipal, id: string, input: { reason: string }) {
    this.assertManage(user, 'cancel settlements');
    await this.prisma.$transaction(async (tx) => {
      const s = await this.lock(tx, id);
      this.companyAccess.assertCompanyAccess(user, s.companyId);
      if (s.status === 'draft') throw new BadRequestException('A draft is deleted, not cancelled.');
      if (s.status !== 'issued') {
        throw new BadRequestException('Only an issued settlement can be cancelled. A settled one is changed with a correction.');
      }
      const reason = requireText(input.reason, 'Enter a reason for cancelling.');
      await tx.settlementLine.updateMany({ where: { settlementId: s.id }, data: { holds: false } });
      await tx.settlement.update({
        where: { id: s.id },
        data: { status: 'cancelled', cancelledAt: new Date(), cancelledById: user.id, cancelReason: reason },
      });
      await this.event(tx, s.id, s.companyId, 'cancelled', user, reason, {});
    });
    return this.get(user, id);
  }

  /** Cancels an ended cycle's subscription fee the client will not pay. */
  async waiveSubscription(user: AuthPrincipal, invoiceId: string, input: { reason: string }) {
    this.assertManage(user, 'waive subscription fees');
    const reason = requireText(input.reason, 'Enter a reason for waiving the subscription fee.');
    return this.prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.findUnique({
        where: { id: invoiceId },
        select: { id: true, companyId: true, status: true, invoiceNumber: true, grandTotal: true },
      });
      if (!inv) throw new NotFoundException('Invoice not found.');
      this.companyAccess.assertCompanyAccess(user, inv.companyId);
      if (inv.status === 'paid' || inv.status === 'cancelled') {
        throw new BadRequestException(`This subscription fee is already ${inv.status}.`);
      }
      const held = await tx.settlementLine.findFirst({
        where: { invoiceId: inv.id, kind: 'subscription', holds: true },
        select: { settlement: { select: { number: true } } },
      });
      if (held) {
        throw new BadRequestException(`This fee is in ${held.settlement.number}. Remove it from that settlement first.`);
      }
      await tx.invoice.update({ where: { id: inv.id }, data: { status: 'cancelled' } });
      await this.event(tx, null, inv.companyId, 'subscription_waived', user, reason, {
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        amount: inv.grandTotal.toFixed(2),
      });
      return { invoiceId: inv.id, status: 'cancelled' as const };
    });
  }

  /** Audit trail of one settlement. */
  async history(user: AuthPrincipal, id: string) {
    this.assertRead(user);
    const s = await this.prisma.settlement.findUnique({ where: { id }, select: { companyId: true } });
    if (!s) throw new NotFoundException('Settlement not found.');
    this.companyAccess.assertCompanyAccess(user, s.companyId);
    const rows = await this.prisma.settlementEvent.findMany({ where: { settlementId: id }, orderBy: { createdAt: 'asc' } });
    return rows.map((e) => ({ id: e.id, action: e.action, reason: e.reason, actorId: e.actorId, payload: e.payload, at: e.createdAt }));
  }

  // ---------------------------------------------------------------------------------------------
  // Helpers

  private assertManage(user: AuthPrincipal, action: string) {
    assertAllowed(canManageSettlements(user.role), action);
  }

  private assertRead(user: AuthPrincipal) {
    if (!canReadSettlements(user.role)) {
      throw new ForbiddenException('You do not have permission to view settlements.');
    }
  }

  private parseAmount(value: number | string, opts: { allowNegative: boolean }): Prisma.Decimal {
    let d: Prisma.Decimal;
    try {
      d = new Prisma.Decimal(String(value ?? ''));
    } catch {
      throw new BadRequestException('The amount must be a number.');
    }
    if (!d.isFinite() || d.decimalPlaces() > 2) throw new BadRequestException('The amount must have at most 2 decimals.');
    if (!opts.allowNegative && d.lt(0)) throw new BadRequestException('The amount must be 0 or more.');
    return d;
  }

  private async load(db: PrismaService | Tx, id: string): Promise<SettlementRow> {
    const s = await db.settlement.findUnique({
      where: { id },
      include: { lines: LINE_INCLUDE, company: { select: { name: true } } },
    });
    if (!s) throw new NotFoundException('Settlement not found.');
    return s;
  }

  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM settlements WHERE id = ${id}::uuid FOR UPDATE`;
    const s = await tx.settlement.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Settlement not found.');
    return s;
  }

  private async lockDraft(tx: Tx, user: AuthPrincipal, id: string) {
    const s = await this.lock(tx, id);
    this.companyAccess.assertCompanyAccess(user, s.companyId);
    if (s.status !== 'draft') {
      throw new BadRequestException(`${s.number} is ${s.status}: only a draft can be changed.`);
    }
    return s;
  }

  private async lineOf(tx: Tx, settlementId: string, lineId: string) {
    const line = await tx.settlementLine.findFirst({ where: { id: lineId, settlementId } });
    if (!line) throw new NotFoundException('Line not found in this settlement.');
    return line;
  }

  private lineData(settlementId: string, companyId: string, l: BuiltLine): Prisma.SettlementLineCreateManyInput {
    return lineCreateData(settlementId, companyId, l);
  }

  private async refreshTotals(tx: Tx, settlementId: string) {
    await refreshSettlementTotals(tx, settlementId);
  }

  private amountsOf(l: LineRow) {
    return {
      kind: l.kind,
      cod: money(l.cod),
      codFee: money(l.codFee),
      fulfillmentFee: money(l.fulfillmentFee),
      shippingFee: money(l.shippingFee),
      amount: money(l.amount),
      net: l.net.toFixed(2),
    };
  }

  private async changedLineIds(db: PrismaService | Tx, lines: LineRow[]): Promise<Set<string>> {
    const withSource = lines.filter((l) => l.sourceFingerprint != null);
    if (withSource.length === 0) return new Set();
    const now = await currentFingerprints(db as Tx, withSource);
    return new Set(withSource.filter((l) => now.get(l.id) !== l.sourceFingerprint).map((l) => l.id));
  }

  private async event(
    tx: Tx,
    settlementId: string | null,
    companyId: string,
    action: string,
    user: AuthPrincipal,
    reason: string | null,
    payload: Record<string, unknown>,
  ) {
    await tx.settlementEvent.create({
      data: { settlementId, companyId, action, reason, actorId: user.id, payload: payload as Prisma.InputJsonValue },
    });
  }

  private async fxRate(): Promise<FxRate | null> {
    try {
      const r = await this.fx.usableRate();
      return r ? { usdToOldSypRate: r.rate, source: r.source, at: new Date(r.at) } : null;
    } catch {
      return null;
    }
  }

  private async detail(s: SettlementRow, opts: { admin: boolean }) {
    const changed = s.status === 'draft' ? await this.changedLineIds(this.prisma, s.lines) : new Set<string>();
    const omsIds = s.lines.filter((l) => l.omsOrderId).map((l) => l.omsOrderId!);
    const refIds = s.lines.filter((l) => l.referenceSettlementId).map((l) => l.referenceSettlementId!);
    const [feeChanges, refs] = await Promise.all([
      omsIds.length
        ? this.prisma.omsOrderShippingFeeChange.findMany({ where: { omsOrderId: { in: omsIds } }, orderBy: { createdAt: 'asc' } })
        : [],
      refIds.length ? this.prisma.settlement.findMany({ where: { id: { in: refIds } }, select: { id: true, number: true } }) : [],
    ]);
    const refNumber = new Map(refs.map((r) => [r.id, r.number]));
    const adjustments = new Map<string, { from: string | null; to: string; reason: string; actorId: string | null }>();
    for (const c of feeChanges) {
      const first = adjustments.get(c.omsOrderId);
      adjustments.set(c.omsOrderId, {
        from: first ? first.from : (c.previousAmount?.toFixed(2) ?? null),
        to: c.newAmount.toFixed(2),
        reason: c.reason,
        actorId: c.actorUserId,
      });
    }

    const carrier = opts.admin ? await this.carrierData(s.lines) : new Map<string, Record<string, unknown>>();

    const lines = s.lines.map((l) => {
      const adj = l.omsOrderId ? adjustments.get(l.omsOrderId) : undefined;
      const base: Record<string, unknown> = {
        id: l.id,
        kind: l.kind,
        orderId: l.omsOrderId ?? l.inboundOrderId ?? l.outboundOrderId ?? null,
        omsOrderId: l.omsOrderId,
        inboundOrderId: l.inboundOrderId,
        outboundOrderId: l.outboundOrderId,
        invoiceId: l.invoiceId,
        referenceSettlementId: l.referenceSettlementId,
        referenceSettlementNumber: l.referenceSettlementId ? (refNumber.get(l.referenceSettlementId) ?? null) : null,
        orderNumber: l.orderNumber,
        title: l.title,
        description: l.description,
        basis: l.basis,
        preCutover: l.preCutover,
        cod: money(l.cod),
        codFee: money(l.codFee),
        codFeePercent: money(l.codFeePercent),
        fulfillmentFee: money(l.fulfillmentFee),
        shippingFee: money(l.shippingFee),
        amount: money(l.amount),
        net: l.net.toFixed(2),
        reason: l.reason,
        shippingFeeAdjustment: adj ?? null,
      };
      if (!opts.admin) return base;
      const flags = changed.has(l.id) ? [...l.flags, FLAG_CHANGED_SINCE_DRAFT] : [...l.flags];
      const c = carrier.get(l.id) ?? {};
      if (c.marginStatus === 'loss') flags.push('shipping_loss');
      return { ...base, flags, notes: l.notes, overrides: l.overrides, ...c };
    });

    const summary = summarize(s.lines.map((l) => this.amountsOf(l)));
    const adminSummary: Record<string, unknown> = { ...summary };
    if (opts.admin) {
      let carrierTotal = new Prisma.Decimal(0);
      let marginTotal = new Prisma.Decimal(0);
      let missing = 0;
      for (const c of carrier.values()) {
        if (c.carrierCostUsd != null) carrierTotal = carrierTotal.plus(c.carrierCostUsd as string);
        else missing += 1;
        if (c.shippingMargin != null) marginTotal = marginTotal.plus(c.shippingMargin as string);
      }
      adminSummary.carrierCostsUsd = carrierTotal.toFixed(2);
      adminSummary.shippingMarginUsd = marginTotal.toFixed(2);
      adminSummary.carrierCostMissing = missing;
    }

    return {
      id: s.id,
      number: s.number,
      status: s.status,
      currency: 'USD',
      companyId: s.companyId,
      companyName: s.company.name,
      summary: opts.admin ? adminSummary : summary,
      lines,
      needsAttention: opts.admin ? s.attention : undefined,
      blockers: opts.admin && s.status === 'draft' ? issueBlockers(lines as Array<{ flags?: string[] }>) : undefined,
      negativeHandling: opts.admin ? s.negativeHandling : undefined,
      reference: s.reference,
      settleReason: opts.admin ? s.settleReason : undefined,
      cancelReason: s.cancelReason,
      createdById: opts.admin ? s.createdById : undefined,
      issuedById: opts.admin ? s.issuedById : undefined,
      settledById: opts.admin ? s.settledById : undefined,
      cancelledById: opts.admin ? s.cancelledById : undefined,
      createdAt: s.createdAt,
      issuedAt: s.issuedAt,
      settledAt: s.settledAt,
      cancelledAt: s.cancelledAt,
    };
  }

  /** Admin only: carrier cost in USD and Imdad's shipping margin per OMS line. */
  private async carrierData(lines: LineRow[]) {
    const out = new Map<string, Record<string, unknown>>();
    const omsLines = lines.filter((l) => l.kind === 'oms' && l.omsOrderId);
    if (omsLines.length === 0) return out;
    const orders = await this.prisma.omsOrder.findMany({
      where: { id: { in: omsLines.map((l) => l.omsOrderId!) } },
      select: {
        id: true,
        outboundOrder: {
          select: {
            carrierShipments: {
              where: { supersededAt: null },
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { providerCode: true, shippingCost: true, currency: true, shippingCostSource: true },
            },
          },
        },
      },
    });
    const byOrder = new Map(orders.map((o) => [o.id, o.outboundOrder?.carrierShipments[0] ?? null]));
    const fx = await this.fxRate();
    for (const l of omsLines) {
      const shipment = byOrder.get(l.omsOrderId!) ?? null;
      const usd = carrierCostInUsd(shipment?.shippingCost != null ? { amount: shipment.shippingCost, currency: shipment.currency } : null, fx);
      const margin = l.preCutover ? { status: 'missing' as const, margin: null } : shippingMarginStatus({ imdadFeeUsd: money(l.shippingFee), carrierCostUsd: usd.usd });
      out.set(l.id, {
        carrierName: shipment?.providerCode ?? null,
        carrierCostSource: shipment?.shippingCostSource ?? null,
        carrierCostUsd: usd.usd,
        carrierCostOriginal: 'originalAmount' in usd ? usd.originalAmount : null,
        carrierCostCurrency: 'originalCurrency' in usd ? usd.originalCurrency : null,
        fxRate: 'usdToOldSypRate' in usd ? usd.usdToOldSypRate : null,
        fxSource: 'rateSource' in usd ? usd.rateSource : null,
        fxAt: 'rateAt' in usd ? usd.rateAt : null,
        carrierCostMissingRate: 'missingRate' in usd ? true : undefined,
        shippingMargin: margin.margin,
        marginStatus: margin.status,
      });
    }
    return out;
  }
}

