import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { CodRecordStatus, Prisma, Settlement, SettlementEvent, SettlementLine, SettlementLineType, SettlementStatus } from '@prisma/client';

import { readCompanyIdCatalogFilter } from '../../common/auth/company-read-scope';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { assertFinanceLevel } from '../../common/auth/finance-level.guard';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { chosenPdfLayout, savedPdfLayout, type SettlementPdfLayout } from './settlement-pdf-layout';
import { costInUsd, lineProfitUsd } from '../../common/finance/carrier-cost';
import { FINANCE_AUDIT_ACTIONS, FinanceAuditAction, recordFinanceAudit } from '../../common/finance/finance-audit';
import { assertSettlementsEnabled } from '../../common/finance/go-live-switch';
import { roundMoney, sumMoney, toDecimal } from '../../common/money/money';
import { activeNewSypPerUsd, canSeeDollars } from '../../common/money/money-settings';
import { assertWholeLiraAmount } from '../../common/money/request-currency';
import type { OrderCurrency } from '../../common/money/order-currency';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { legacyOrderCodStatus } from '../cod/cod-lifecycle';
import { isBigChange, parseTypedRate } from '../money/rate-rules';
import {
  EligibilitySource,
  EligibleItem,
  EligibleItemRef,
  LeftOutItem,
  NoEligibilitySource,
  refKey,
  SETTLEMENT_ELIGIBILITY_SOURCE,
} from './eligibility-source';
import { builderPick, eligibilityPeriod } from './settlement-builder';
import {
  isEditable,
  lineAmounts,
  presentNet,
  reasonRequired,
  settlementNumber,
  SOURCED_LINE_TYPES,
  validReason,
  whoOwes,
} from './settlement-rules';
import { buildSettlementExport } from './settlement-export';
import type { IssueSettlementDto, SettleDto, SettlementRateDto } from './settlements.dto';
import {
  AMOUNT_FIELDS,
  type AmountEditInput,
  type AmountField,
  CALCULATED_FIELDS,
  type CalculatedField,
  isTyped,
  itemAmountsWithOverrides,
  lineAfterAmountEdit,
  planAmountEdit,
  type TypedAmounts,
  withoutTyped,
} from './settlement-amounts';
import { buildClientCopy } from './settlement-client-copy';
import {
  countLines,
  currencyLabel,
  isLinePaid,
  joinedReference,
  lineCurrency,
  MONEY_OF_LINE,
  partOfLine,
  payment,
  settlementParts,
  settlementPartViews,
  withCurrency,
  type LineCount,
  type PaidDates,
} from './settlement-parts';
import { buildStatement, statementParts, settlementProfit } from './settlement-statement';
import { loadLineDetails } from './settlement-line-details';
import { settlementLineSums } from './settlement-line-sums';
import { isLateCodLine, lateCodReason } from './late-cod';
import { recomputeSettlementTotals, syncOrderEditCorrections } from './order-edit-money';
import {
  askBeforeBigChange,
  chargesInDollars,
  feesInDollarsView,
  lineMoneyFor,
  NO_RATE_TEXT,
  NoUsableRateException,
  rateChoice,
  rateInUse,
  rateView,
  SettlementRateChangedException,
} from './settlement-lira';
import { buildDashboard, type CodBucketRow, listTotals, type OpenRow, notifyClient } from './settlement-dashboard';
import type { TabularExportFormat } from '../../common/utils/tabular-export.util';

type Tx = Prisma.TransactionClient;

export const SETTLEMENT_REASON_MESSAGE = 'Give a reason of at least 3 characters. / اذكر سبباً من 3 أحرف على الأقل.';

/** What the settlement history records (FIN-0102); the client sees these once Issued. */
export const SETTLEMENT_ACTIONS = {
  CREATED: 'created',
  LINES_ADDED: 'lines_added',
  LINE_REMOVED: 'line_removed',
  CUSTOM_LINE_ADDED: 'custom_line_added',
  CORRECTION_LINE_ADDED: 'correction_line_added',
  SHIPPING_FEE_EDITED: 'shipping_fee_edited',
  /** D-143: amounts of a line edited (the client sees the event and its reason once Issued). */
  AMOUNTS_EDITED: 'amounts_edited',
  /** D-143: only the carrier cost changed; internal, never shown to the client (I-03). */
  CARRIER_COST_EDITED: 'carrier_cost_edited',
  LINE_REFRESHED: 'line_refreshed',
  /** D-172: a draft counted again because the exchange rate moved; internal, no client reads a rate. */
  RATE_CHANGED: 'rate_changed',
  /** D-174: a super admin chose a special rate, or went back to the global one; internal too. */
  SPECIAL_RATE_CHANGED: 'special_rate_changed',
  ISSUED: 'issued',
  /** D-175: one currency was paid while the settlement has, or had, another one. */
  CURRENCY_PAID: 'currency_paid',
  SETTLED: 'settled',
  CANCELLED: 'cancelled',
} as const;

const LINE_ORDER: Prisma.SettlementLineOrderByWithRelationInput[] = [{ createdAt: 'asc' }, { id: 'asc' }];

@Injectable()
export class SettlementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
    @Optional() @Inject(SETTLEMENT_ELIGIBILITY_SOURCE) source?: EligibilitySource,
  ) {
    this.source = source ?? new NoEligibilitySource();
  }

  private readonly source: EligibilitySource;

  // ------------------------------------------------------------------ reads

  async list(user: AuthPrincipal, query: { companyId?: string; status?: SettlementStatus; currency?: 'SYP' | 'USD'; page?: number; limit?: number }) {
    assertSettlementsEnabled();
    assertFinanceLevel(user, 'read');
    const companyId = readCompanyIdCatalogFilter(this.companyAccess, user, query.companyId);
    const limit = Math.min(Math.max(Number(query.limit) || 25, 1), 100);
    const page = Math.max(Number(query.page) || 1, 1);
    const where: Prisma.SettlementWhereInput = {
      ...(companyId ? { companyId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.currency ? withCurrency(query.currency) : {}),
    };
    return withTenantRls(this.prisma, user, async (tx) => {
      const [rows, total] = await Promise.all([
        tx.settlement.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        tx.settlement.count({ where }),
      ]);
      // FIN-0123: totals of the filtered list in the admin sign; Cancelled settlements move no money.
      const sum = await tx.settlement.aggregate({
        where: { AND: [where, { status: { not: 'cancelled' } }] },
        _sum: {
          codTotal: true, chargesTotal: true, adjustmentsTotal: true, net: true,
          codTotalSyp: true, chargesTotalSyp: true, adjustmentsTotalSyp: true, netSyp: true,
        },
        _count: { _all: true },
      });
      // D-188: the whole filtered list, not only this page: its total of Emdad's charges is in dollars too.
      const withLira = canSeeDollars(user) ? await tx.settlement.findMany({ where: { AND: [where, { chargesTotalSyp: { not: 0 } }] }, select: { id: true } }) : [];
      const sums = await settlementLineSums(tx, [...new Set([...rows, ...withLira].map((s) => s.id))]);
      const chargesUsd = canSeeDollars(user) ? sumMoney(withLira.map(({ id }) => sums.get(id)!.chargesUsd)).toFixed(2) : undefined;
      return {
        items: rows.map((s) => {
          const { count, company } = sums.get(s.id)!;
          return { ...adminSettlementView(s, count), company: { id: s.companyId, name: company }, lineCount: count.USD + count.SYP_NEW };
        }),
        totals: listTotals(sum._count._all, sum._sum, chargesUsd),
        total,
        page,
        limit,
      };
    });
  }

  async get(user: AuthPrincipal, id: string) {
    assertSettlementsEnabled();
    assertFinanceLevel(user, 'read');
    return withTenantRls(this.prisma, user, (tx) => this.detail(tx, user, id));
  }

  /** `globalRate`: when the caller has read it already. */
  private async detail(tx: Tx, user: AuthPrincipal, id: string, globalRate?: Prisma.Decimal | null) {
    const s = await tx.settlement.findUnique({
      where: { id },
      include: {
        company: { select: { id: true, name: true } },
        lines: { orderBy: LINE_ORDER },
        events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!s) throw new NotFoundException('Settlement not found.');
    this.companyAccess.validateResourceOwnership(user, s);
    const details = await loadLineDetails(tx, s.lines);
    const lineCount = countLines(s.lines);
    const view = adminSettlementView(s, lineCount);
    // D-172: only a settlement with lira has a rate, and only a super admin reads the dollars behind its fees.
    const hasRate = lineCount.SYP_NEW > 0 || s.ownSypPerUsd !== null;
    const rateNow = !hasRate ? null : globalRate === undefined ? await liveRate(tx, s) : globalRate;
    const dollarsAt = canSeeDollars(user) ? s.newSypPerUsd : null;
    const liraLines = s.lines.filter((l) => !l.removedAt && lineCurrency(l) === 'SYP_NEW');
    // Milestone 11 (FIN-0125..FIN-0127): the statement views, reconciling to the same net. D-171: one per currency.
    const partOf = partOfLine(s.lines);
    const statementOf = (currency: OrderCurrency) =>
      buildStatement(s.lines.filter((l) => partOf(l) === currency), 'admin', details, currency, dollarsAt);
    const feesUsd = dollarsAt && liraLines.length ? feesInDollarsView(liraLines, dollarsAt) : null;
    return {
      ...view,
      rate: lineCount.SYP_NEW > 0 ? rateView(s, rateNow) : null,
      rateChoice: hasRate && s.status === 'draft' ? rateChoice(s, rateNow) : null,
      parts: view.parts.map((p) => ({
        ...p,
        ...(feesUsd && p.currency === 'SYP_NEW' ? { feesUsd, chargesUsd: chargesInDollars(feesUsd) } : {}),
        statement: statementOf(p.currency),
      })),
      company: s.company,
      profit: dollarsAt && liraLines.length ? settlementProfit(s.lines, dollarsAt) : null,
      lines: s.lines.map((l) => adminLineView(l, dollarsAt)),
      events: await withRateAuthors(tx, s.events),
      statement: view.net === null ? null : statementOf('USD'),
    };
  }

  /**
   * The copy of one settlement that staff print for the client: the client statement (client sign, no
   * carrier cost or margin), so carrier data never reaches the page that is printed.
   */
  async clientCopy(user: AuthPrincipal, id: string) {
    return (await this.clientPdfData(user, id)).copy;
  }

  /** P-007: the client copy with the sorting and grouping of its PDF: what is chosen now, else the client's default. */
  async clientPdfData(user: AuthPrincipal, id: string, chosen: Partial<SettlementPdfLayout> = {}) {
    assertSettlementsEnabled();
    assertFinanceLevel(user, 'read');
    return withTenantRls(this.prisma, user, async (tx) => {
      const s = await tx.settlement.findUnique({
        where: { id },
        include: { company: { select: { id: true, name: true, settlementPdfLayout: true } }, lines: { orderBy: LINE_ORDER } },
      });
      if (!s) throw new NotFoundException('Settlement not found.');
      this.companyAccess.validateResourceOwnership(user, s);
      return {
        copy: buildClientCopy(s, await loadLineDetails(tx, s.lines)),
        layout: chosenPdfLayout(chosen, s.company.settlementPdfLayout),
      };
    });
  }

  /** P-007: the client's default for the PDF, for the choices on the print page. */
  async pdfLayout(user: AuthPrincipal, id: string) {
    assertSettlementsEnabled();
    assertFinanceLevel(user, 'read');
    return withTenantRls(this.prisma, user, async (tx) => {
      const { company } = await this.settlementCompany(tx, user, id);
      return { company: { id: company.id, name: company.name }, layout: savedPdfLayout(company.settlementPdfLayout) };
    });
  }

  /** P-007: saves the default of this settlement's client; every later PDF uses it, in the client portal too. */
  async savePdfLayout(user: AuthPrincipal, id: string, next: SettlementPdfLayout) {
    assertSettlementsEnabled();
    assertFinanceLevel(user, 'write');
    return withTenantRls(this.prisma, user, async (tx) => {
      const { company } = await this.settlementCompany(tx, user, id);
      const layout: SettlementPdfLayout = { sort: next.sort, dir: next.dir, group: next.group };
      await tx.company.update({ where: { id: company.id }, data: { settlementPdfLayout: layout } });
      await recordFinanceAudit(tx, user, {
        action: FINANCE_AUDIT_ACTIONS.SETTLEMENT_PDF_LAYOUT_SAVED,
        resourceType: 'company',
        resourceId: company.id,
        companyId: company.id,
        before: savedPdfLayout(company.settlementPdfLayout),
        after: layout,
      });
      return { company: { id: company.id, name: company.name }, layout };
    });
  }

  private async settlementCompany(tx: Tx, user: AuthPrincipal, id: string) {
    const s = await tx.settlement.findUnique({
      where: { id },
      select: { companyId: true, company: { select: { id: true, name: true, settlementPdfLayout: true } } },
    });
    if (!s) throw new NotFoundException('Settlement not found.');
    this.companyAccess.validateResourceOwnership(user, s);
    return s;
  }

  /** FIN-0218: the admin export of one settlement (any status), from the same statement as the screen. */
  async exportOne(user: AuthPrincipal, id: string, format: TabularExportFormat) {
    assertSettlementsEnabled();
    assertFinanceLevel(user, 'read');
    return withTenantRls(this.prisma, user, async (tx) => {
      const s = await tx.settlement.findUnique({
        where: { id },
        include: { company: { select: { name: true } }, lines: { orderBy: LINE_ORDER } },
      });
      if (!s) throw new NotFoundException('Settlement not found.');
      this.companyAccess.validateResourceOwnership(user, s);
      return buildSettlementExport(
        format,
        { ...s, companyName: s.company.name },
        statementParts(s, s.lines, 'admin', await loadLineDetails(tx, s.lines), canSeeDollars(user) ? s.newSypPerUsd : null),
        canSeeDollars(user),
      );
    });
  }

  /**
   * FIN-0121 (R-110, D-102): the finance dashboard. Every figure is counted once: an Available COD on
   * an open (Draft or Issued) settlement is shown with that settlement, never again as unsettled;
   * Pending is never added to Available; invalidated and returned CODs are never counted. D-175: a currency that was
   * paid while the other one of the same settlement is open is not owed any more. D-179: one amount per currency.
   */
  async dashboard(user: AuthPrincipal, query: { companyId?: string } = {}) {
    assertSettlementsEnabled();
    assertFinanceLevel(user, 'read');
    const companyId = readCompanyIdCatalogFilter(this.companyAccess, user, query.companyId);
    const company = companyId ? Prisma.sql`AND c.company_id = ${companyId}::uuid` : Prisma.empty;
    const sCompany = companyId ? Prisma.sql`AND s.company_id = ${companyId}::uuid` : Prisma.empty;
    return withTenantRls(this.prisma, user, async (tx) => {
      const cod = await tx.$queryRaw<CodBucketRow[]>`
        WITH cur AS (
          SELECT c.id, c.status::text AS status, c.currency,
                 c.original_amount + COALESCE((SELECT SUM(a.amount) FROM cod_adjustments a WHERE a.cod_record_id = c.id), 0) AS amount,
                 EXISTS (SELECT 1 FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id
                         WHERE l.cod_record_id = c.id AND l.removed_at IS NULL AND s.status IN ('draft', 'issued')) AS on_open
          FROM cod_records c
          WHERE c.status IN ('pending', 'available') ${company}
        )
        SELECT CASE WHEN status = 'pending' THEN 'pending' WHEN on_open THEN 'on_open' ELSE 'available' END AS bucket,
               currency, COUNT(*)::bigint AS n, SUM(amount) AS amount
        FROM cur GROUP BY 1, currency`;
      // The totals of each currency that is not paid yet. The row without a currency counts every settlement once.
      const open = await tx.$queryRaw<OpenRow[]>`
        SELECT s.status::text AS status, p.currency, COUNT(DISTINCT s.id)::bigint AS n,
               COUNT(DISTINCT s.id) FILTER (WHERE p.net > 0)::bigint AS n_client,
               COUNT(DISTINCT s.id) FILTER (WHERE p.net < 0)::bigint AS n_emdad,
               SUM(GREATEST(p.net, 0)) AS owes_client,
               SUM(GREATEST(-p.net, 0)) AS owes_emdad,
               SUM((SELECT SUM(l.subscription_fee) FROM settlement_lines l
                    WHERE l.settlement_id = s.id AND l.removed_at IS NULL AND l.currency = p.currency AND p.net IS NOT NULL)) AS subscription,
               SUM(p.adjustments) AS adjustments
        FROM settlements s
        CROSS JOIN LATERAL (VALUES
          ('USD', CASE WHEN s.usd_paid_at IS NULL THEN s.net END, CASE WHEN s.usd_paid_at IS NULL THEN s.adjustments_total END),
          ('SYP_NEW', CASE WHEN s.syp_paid_at IS NULL THEN s.net_syp END, CASE WHEN s.syp_paid_at IS NULL THEN s.adjustments_total_syp END)
        ) AS p(currency, net, adjustments)
        WHERE s.status IN ('draft', 'issued') ${sCompany}
        GROUP BY GROUPING SETS ((s.status, p.currency), (s.status))`;
      const rows = await tx.settlement.findMany({
        where: { status: { in: ['draft', 'issued'] }, ...(companyId ? { companyId } : {}) },
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        take: 100,
      });
      const sums = await settlementLineSums(tx, rows.map((s) => s.id));
      return buildDashboard(
        cod,
        open,
        rows.map((s) => ({ ...s, company: { id: s.companyId, name: sums.get(s.id)!.company } })),
        canSeeDollars(user) ? (id) => sums.get(id)!.chargesUsd.toFixed(2) : undefined,
      );
    });
  }

  /** Eligible items for the client (part B fills this; FIN-0094 builds drafts from it). */
  async eligible(user: AuthPrincipal, id: string) {
    assertSettlementsEnabled();
    assertFinanceLevel(user, 'write');
    const s = await this.prisma.settlement.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Settlement not found.');
    this.companyAccess.validateResourceOwnership(user, s);
    const items = await this.source.list(s.companyId, eligibilityPeriod(s), this.prisma);
    if (!items.some((i) => isLira(i) || i.carrierCostLira)) return items;
    const { newSypPerUsd } = rateInUse(s, await activeNewSypPerUsd(this.prisma));
    return items.filter((i) => newSypPerUsd || !isLira(i)).map((i) => withCostInDollars(isLira(i) ? withLiraFees(i, newSypPerUsd) : i, newSypPerUsd));
  }

  /** D-111, D-171: orders left out of this settlement's eligible items, with the reason. */
  async leftOut(user: AuthPrincipal, id: string) {
    assertSettlementsEnabled();
    assertFinanceLevel(user, 'write');
    const s = await this.prisma.settlement.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Settlement not found.');
    this.companyAccess.validateResourceOwnership(user, s);
    const period = eligibilityPeriod(s);
    const leftOut = this.source.listLeftOut ? await this.source.listLeftOut(s.companyId, period, this.prisma) : [];
    if (rateInUse(s, await activeNewSypPerUsd(this.prisma)).newSypPerUsd) return leftOut;
    const waiting = (await this.source.list(s.companyId, period, this.prisma)).filter(isLira);
    return [...leftOut, ...waiting.map(leftOutWithoutRate)];
  }

  // ------------------------------------------------------------------ writes

  /** FIN-0092: an empty Draft for one client, optionally for a period (the builder is FIN-0094). */
  async createDraft(
    user: AuthPrincipal,
    dto: { companyId: string; periodFrom?: string | null; periodTo?: string | null; notes?: string | null; build?: boolean },
  ) {
    assertSettlementsEnabled();
    assertFinanceLevel(user, 'write');
    if (!dto.companyId) throw new BadRequestException('Choose the client.');
    this.companyAccess.validateResourceOwnership(user, { companyId: dto.companyId });
    const periodFrom = dto.periodFrom ? new Date(dto.periodFrom) : null;
    const periodTo = dto.periodTo ? new Date(dto.periodTo) : null;
    if (periodFrom && periodTo && periodFrom > periodTo) {
      throw new BadRequestException('The period must start before it ends.');
    }
    // FIN-0093: a builder racing another draft for the same item answers 409, not 500.
    return withTenantRls(this.prisma, user, async (tx) => {
      const company = await tx.company.findUnique({ where: { id: dto.companyId }, select: { id: true } });
      if (!company) throw new NotFoundException('Client not found.');
      const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('settlement_number_seq') AS n`;
      const s = await tx.settlement.create({
        data: {
          companyId: dto.companyId,
          number: settlementNumber(new Date().getUTCFullYear(), n),
          periodFrom,
          periodTo,
          notes: dto.notes?.trim() || null,
          createdBy: user.id,
        },
      });
      await this.event(tx, s, user, SETTLEMENT_ACTIONS.CREATED, null, { periodFrom, periodTo, build: !!dto.build });
      await this.audit(tx, user, FINANCE_AUDIT_ACTIONS.SETTLEMENT_CREATED, s, null, null, { status: s.status, number: s.number });
      let built:
        | { added: number; skippedWithoutPrice: number; skippedNoRule: number; skippedCorrected: number; skippedNoRate: number; skippedOldCurrency: number }
        | undefined;
      const globalRate = dto.build ? await activeNewSypPerUsd(tx) : undefined;
      if (globalRate !== undefined) {
        // FIN-0094 (D-107, D-108): every eligible unsettled item of the client in the period, at its fixed
        // price; an item whose fee is not fixed yet is left out (listed, never guessed).
        // D-172: both currencies in one press; without a rate the lira orders wait and the dollar orders go on.
        const { newSypPerUsd } = rateInUse(s, globalRate);
        const items = await this.source.list(s.companyId, eligibilityPeriod(s), tx);
        const waiting = newSypPerUsd ? [] : items.filter(isLira);
        const pick = builderPick(newSypPerUsd ? items : items.filter((i) => !isLira(i)));
        const added: string[] = [];
        for (const item of pick.take) added.push((await this.insertSourcedLine(tx, s, item, user, newSypPerUsd)).id);
        if (added.length) {
          await this.event(tx, s, user, SETTLEMENT_ACTIONS.LINES_ADDED, null, {
            lineIds: added,
            builder: true,
            skippedWithoutPrice: pick.skipped.map((i) => ({ sourceType: i.sourceType, sourceId: i.sourceId })),
            ...(pick.corrected.length ? { skippedCorrected: pick.corrected.map((i) => ({ sourceType: i.sourceType, sourceId: i.sourceId })) } : {}),
          });
          await recomputeSettlementTotals(tx, s.id, pick.take.some(isLira) ? { newSypPerUsd } : {});
        }
        // D-111, D-171: orders that are never added by themselves; say how many, by reason.
        const leftOut = this.source.listLeftOut ? await this.source.listLeftOut(dto.companyId, eligibilityPeriod(s), tx) : [];
        const leftOutFor = (code: LeftOutItem['code']) => leftOut.filter((i) => i.code === code).length;
        built = {
          added: added.length,
          skippedWithoutPrice: pick.skipped.length,
          skippedNoRule: leftOutFor('fee_rule_missing'),
          skippedCorrected: pick.corrected.length,
          skippedNoRate: waiting.length,
          skippedOldCurrency: leftOutFor('old_currency'),
        };
      }
      // D-151: differences of orders edited after they were settled go on the client's next settlement.
      const corrections = await syncOrderEditCorrections(tx, user, s);
      if (built) built.skippedNoRate += corrections.withoutRate;
      if (built && built.skippedNoRate > 0 && built.added + corrections.touched === 0) throw new NoUsableRateException();
      const detail = await this.detail(tx, user, s.id, globalRate);
      return built ? { ...detail, built } : detail;
    }).catch((err) => {
      throw mapDbError(err);
    });
  }

  /** FIN-0095: adds eligible items (each must be eligible now and on no other line). */
  async addItems(user: AuthPrincipal, id: string, refs: EligibleItemRef[], reason?: string | null) {
    if (!refs?.length) throw new BadRequestException('Choose at least one item.');
    return this.mutate(user, id, async (tx, s) => {
      const why = this.reasonFor(s.status, reason);
      const added: string[] = [];
      const now = await this.resolveAll(s.companyId, refs, tx);
      const lira = [...now.values()].some((i) => i && isLira(i));
      if (lira) assertTakesLira(s);
      const cost = [...now.values()].some((i) => i?.carrierCostLira);
      const newSypPerUsd = lira || cost ? rateInUse(s, await liveRate(tx, s)).newSypPerUsd : null;
      for (const ref of refs) {
        const item = now.get(refKey(ref)) ?? null;
        if (!item || item.companyId !== s.companyId) {
          throw new InvalidStateException(`${ref.sourceType} ${ref.sourceId} is not eligible for this client's settlement.`);
        }
        assertPartOpen(item, s);
        const line = await this.insertSourcedLine(tx, s, item, user, newSypPerUsd);
        added.push(line.id);
      }
      await this.event(tx, s, user, SETTLEMENT_ACTIONS.LINES_ADDED, why, { lineIds: added, refs });
      // One rate for the whole draft: the lines that were here are counted again when it moved.
      if (lira && newSypPerUsd && !s.newSypPerUsd?.eq(newSypPerUsd)) await this.reviewSources(tx, s, user);
    });
  }

  /** FIN-0095: removing a line frees its item (it becomes eligible again). */
  async removeLine(user: AuthPrincipal, id: string, lineId: string, reason?: string | null) {
    return this.mutate(user, id, async (tx, s) => {
      const why = this.reasonFor(s.status, reason);
      const line = await this.activeLine(tx, s, lineId);
      await tx.settlementLine.update({
        where: { id: line.id },
        data: { removedAt: new Date(), removedBy: user.id, removeReason: why },
      });
      await this.event(tx, s, user, SETTLEMENT_ACTIONS.LINE_REMOVED, why, { lineId: line.id, description: line.description }, line.id);
    });
  }

  /** FIN-0096: a custom line (+ = Emdad owes the client, - = the client owes Emdad), always with a reason. */
  async addCustomLine(
    user: AuthPrincipal,
    id: string,
    dto: { description: string; amount: number | string; reason: string; currency?: 'SYP' | 'USD' },
  ) {
    return this.mutate(user, id, async (tx, s) => {
      const why = validReason(dto.reason);
      if (!why) throw new BadRequestException(SETTLEMENT_REASON_MESSAGE);
      const description = dto.description?.trim();
      if (!description) throw new BadRequestException('Describe the line.');
      const currency = await this.customLineCurrency(tx, s, dto.currency);
      assertPartOpen({ currency }, s);
      const amount = this.nonZeroAmount(dto.amount, currency);
      if (currency === 'SYP_NEW') await this.startLira(tx, s);
      const a = lineAmounts({ adjustment: amount });
      const line = await tx.settlementLine.create({
        data: {
          settlementId: s.id,
          companyId: s.companyId,
          lineType: 'custom',
          currency,
          description,
          adjustment: a.adjustment,
          net: a.net,
          reason: why,
          createdBy: user.id,
        },
      });
      await this.event(tx, s, user, SETTLEMENT_ACTIONS.CUSTOM_LINE_ADDED, why, { lineId: line.id, amount: a.adjustment.toFixed(2), currency }, line.id);
    });
  }

  /** D-176: a settlement in one currency answers it alone; with both, the person says which one. */
  private async customLineCurrency(tx: Tx, s: LockedSettlement, given?: 'SYP' | 'USD'): Promise<OrderCurrency> {
    if (given) return CURRENCY_OF[given];
    const on = [...(await currenciesOn(tx, s.id))];
    if (on.length > 1) throw new BadRequestException('Choose SYP or dollars. / اختر الليرة السورية أو الدولار.');
    return on[0] ?? 'USD';
  }

  /** The first lira on a dollar draft: from here the settlement has a rate, as it would with a lira order. */
  private async startLira(tx: Tx, s: LockedSettlement): Promise<void> {
    assertTakesLira(s);
    if (s.newSypPerUsd) return;
    const { newSypPerUsd } = rateInUse(s, await liveRate(tx, s));
    if (!newSypPerUsd) throw new NoUsableRateException();
    await tx.settlement.update({ where: { id: s.id }, data: { newSypPerUsd } });
  }

  /**
   * FIN-0099 (D-003): a mistake in a Settled settlement is corrected by a line in the client's next
   * (Draft or Issued) settlement, linked to the original line, with a reason. The Settled one never changes.
   * D-177: in the currency of the original line.
   */
  async addCorrectionLine(
    user: AuthPrincipal,
    id: string,
    dto: { correctsLineId: string; amount: number | string; reason: string; description?: string | null },
  ) {
    return this.mutate(user, id, async (tx, s) => {
      const why = validReason(dto.reason);
      if (!why) throw new BadRequestException(SETTLEMENT_REASON_MESSAGE);
      const original = await tx.settlementLine.findUnique({
        where: { id: dto.correctsLineId },
        include: { settlement: { select: { number: true, status: true, companyId: true, sypPaidAt: true, usdPaidAt: true } } },
      });
      if (!original || original.settlement.companyId !== s.companyId) {
        throw new NotFoundException('The line to correct was not found for this client.');
      }
      if (!isLinePaid(original, original.settlement) || original.removedAt) {
        throw new InvalidStateException('Only a line of a Settled settlement, or of a currency that is already paid, is corrected with a correction line. / لا يصحَّح بسطر تصحيح إلا سطر من تسوية مسددة أو من عملة مدفوعة.');
      }
      const currency = lineCurrency(original);
      assertPartOpen({ currency }, s);
      const amount = this.nonZeroAmount(dto.amount, currency);
      if (currency === 'SYP_NEW') await this.startLira(tx, s);
      const a = lineAmounts({ adjustment: amount });
      const line = await tx.settlementLine.create({
        data: {
          settlementId: s.id,
          companyId: s.companyId,
          lineType: 'correction',
          currency,
          description: dto.description?.trim() || `Correction of ${original.settlement.number}: ${original.description}`,
          adjustment: a.adjustment,
          net: a.net,
          reason: why,
          correctsLineId: original.id,
          createdBy: user.id,
        },
      });
      await this.event(
        tx,
        s,
        user,
        SETTLEMENT_ACTIONS.CORRECTION_LINE_ADDED,
        why,
        { lineId: line.id, correctsLineId: original.id, correctsSettlement: original.settlement.number, amount: a.adjustment.toFixed(2), currency },
        line.id,
      );
    });
  }

  /**
   * FIN-0214: on a Draft or Issued settlement an admin may change the shipping fee charged for an
   * order, with a reason; the line, the totals and the margin follow, and the order keeps the new fee.
   * D-176: on a lira line it is lira of this settlement alone, so the order keeps its dollar price.
   */
  async editShippingFee(user: AuthPrincipal, id: string, lineId: string, dto: { shippingFee: number | string; reason: string }) {
    return this.mutate(user, id, async (tx, s) => {
      const why = validReason(dto.reason);
      if (!why) throw new BadRequestException(SETTLEMENT_REASON_MESSAGE);
      const line = await this.activeLine(tx, s, lineId);
      if (line.lineType !== 'oms_order' || !line.sourceId) {
        throw new BadRequestException('Only an OMS order line has a shipping fee.');
      }
      if (isLira(line)) return this.typeAmounts(tx, s, user, line, { shippingFee: dto.shippingFee }, why);
      const fee = toDecimal(dto.shippingFee);
      if (!/^\d+(\.\d{1,2})?$/.test(String(dto.shippingFee).trim()) || fee.isNegative()) {
        throw new BadRequestException('Enter a shipping fee like 3.50 (0 or more, at most 2 decimals).');
      }
      const a = lineAmounts({ ...line, shippingFee: fee });
      await tx.settlementLine.update({
        where: { id: line.id },
        data: { shippingFee: a.shippingFee, net: a.net, shippingFeeEdited: true },
      });
      await this.syncOrderShippingFee(tx, s, line.sourceId, a.shippingFee);
      const before = { shippingFee: line.shippingFee.toFixed(2), net: line.net.toFixed(2) };
      const after = { shippingFee: a.shippingFee.toFixed(2), net: a.net.toFixed(2) };
      await this.event(tx, s, user, SETTLEMENT_ACTIONS.SHIPPING_FEE_EDITED, why, { lineId: line.id, before, after }, line.id);
      await recordFinanceAudit(tx, user, {
        action: FINANCE_AUDIT_ACTIONS.SHIPPING_FEE_ADJUSTED,
        resourceType: 'oms_order',
        resourceId: line.sourceId,
        companyId: s.companyId,
        reason: why,
        before: { ...before, settlementId: s.id },
        after: { ...after, settlementId: s.id },
      });
    });
  }

  /**
   * D-143 (owner 2026-12-17): on a Draft or Issued settlement an admin edits every money amount of a
   * line its type has (COD, COD fee, fulfillment, shipping, carrier cost, subscription, adjustment),
   * always with a reason. The COD goes through an audited COD correction and the order; the shipping fee
   * through the order (FIN-0214); the other fees are kept as overrides a refresh never reverts. The
   * line's net and the totals follow; a settlement event and a finance audit row keep the reason.
   * D-176: on a lira line only the COD leaves this settlement; `typeAmounts` does the rest.
   */
  async editAmounts(user: AuthPrincipal, id: string, lineId: string, dto: AmountEditInput & { calculated?: CalculatedField[]; reason: string }) {
    return this.mutate(user, id, async (tx, s) => {
      const why = validReason(dto.reason);
      if (!why) throw new BadRequestException(SETTLEMENT_REASON_MESSAGE);
      const line = await this.activeLine(tx, s, lineId);
      if (isLira(line)) return this.typeAmounts(tx, s, user, line, dto, why);
      if (dto.calculated?.length) throw new BadRequestException('Only an amount typed on a SYP line goes back to the calculated price. / لا يعود إلى السعر المحسوب إلا مبلغ مكتوب على سطر بالليرة السورية.');
      const plan = planAmountEdit(line, dto);
      const next = lineAfterAmountEdit(line, plan);
      if (plan.codAmount !== undefined) await this.correctCod(tx, s, line, plan.codAmount, why, user);
      const { amountOverrides, ...amounts } = next.data;
      await tx.settlementLine.update({
        where: { id: line.id },
        data: { ...amounts, ...(amountOverrides ? { amountOverrides: amountOverrides as Prisma.InputJsonValue } : {}) },
      });
      if (plan.shippingFee !== undefined && line.lineType === 'oms_order' && line.sourceId) {
        await this.syncOrderShippingFee(tx, s, line.sourceId, next.data.shippingFee);
        await recordFinanceAudit(tx, user, {
          action: FINANCE_AUDIT_ACTIONS.SHIPPING_FEE_ADJUSTED,
          resourceType: 'oms_order',
          resourceId: line.sourceId,
          companyId: s.companyId,
          reason: why,
          before: { shippingFee: next.before.shippingFee, net: next.before.net, settlementId: s.id },
          after: { shippingFee: next.after.shippingFee, net: next.after.net, settlementId: s.id },
        });
      }
      const internalOnly = next.changed.every((f) => f === 'carrierCost');
      await this.event(
        tx,
        s,
        user,
        internalOnly ? SETTLEMENT_ACTIONS.CARRIER_COST_EDITED : SETTLEMENT_ACTIONS.AMOUNTS_EDITED,
        why,
        { lineId: line.id, changed: next.changed, before: next.before, after: next.after },
        line.id,
      );
      await recordFinanceAudit(tx, user, {
        action: FINANCE_AUDIT_ACTIONS.SETTLEMENT_LINE_AMOUNTS_EDITED,
        resourceType: 'settlement_line',
        resourceId: line.id,
        companyId: s.companyId,
        reason: why,
        before: { ...next.before, settlementId: s.id, settlementNumber: s.number },
        after: { ...next.after, changed: next.changed, settlementId: s.id, settlementNumber: s.number },
      });
    });
  }

  /**
   * D-176: amounts typed on a lira line, in whole lira. They stay on this settlement: a typed fee has no dollar price
   * behind it any more and is never written on the order, whose fee is in dollars. A changed COD is in lira on both
   * sides, so it goes to the COD record and the order. `calculated` takes typed amounts away again.
   */
  private async typeAmounts(
    tx: Tx,
    s: LockedSettlement,
    user: AuthPrincipal,
    line: LineWithCod,
    dto: AmountEditInput & { calculated?: CalculatedField[] },
    why: string,
  ): Promise<void> {
    const has = (f: AmountField) => String(dto[f] ?? '').trim() !== '';
    if ((has('carrierCost') || dto.calculated?.includes('carrierCost')) && !canSeeDollars(user)) {
      throw new ForbiddenException('This action requires super admin access.');
    }
    if (dto.calculated?.some(has)) throw new BadRequestException('Type an amount or go back to the calculated price, not both. / اكتب مبلغاً أو ارجع إلى السعر المحسوب، لا الاثنين معاً.');
    const back = CALCULATED_FIELDS.filter((f) => dto.calculated?.includes(f) && isTyped(line, f));
    const plan = back.length && !AMOUNT_FIELDS.some(has) ? {} : planAmountEdit(line, dto);
    if (plan.codAmount !== undefined) await this.correctCod(tx, s, line, plan.codAmount, why, user);

    let start = line;
    if (back.length) {
      const now = await this.currentItem(tx, s.companyId, line);
      if (!now.ok) throw new InvalidStateException(`${now.problem}. Remove the line instead.`);
      const kept = withoutTyped(line, back);
      const own = this.amountsFor(now.item, s.newSypPerUsd, kept).data;
      start = { ...kept, ...Object.fromEntries(back.map((f) => [f, own[f]])) };
      if (back.includes('shippingFee')) start.shippingFeeUsd = own.shippingFeeUsd;
      if (back.includes('fulfillmentFee')) start.fulfillmentFeeUsd = own.fulfillmentFeeUsd;
      if (back.includes('subscriptionFee')) start.subscriptionFeeUsd = own.subscriptionFeeUsd;
    }
    const next = lineAfterAmountEdit(start, plan);
    const { before } = lineAfterAmountEdit(line, {});
    const { amountOverrides, ...amounts } = next.data;
    await tx.settlementLine.update({
      where: { id: line.id },
      data: {
        ...amounts,
        shippingFeeUsd: plan.shippingFee ? null : start.shippingFeeUsd,
        fulfillmentFeeUsd: plan.fulfillmentFee ? null : start.fulfillmentFeeUsd,
        subscriptionFeeUsd: plan.subscriptionFee ? null : start.subscriptionFeeUsd,
        amountOverrides: amountOverrides ?? Prisma.DbNull,
      },
    });
    const changed = AMOUNT_FIELDS.filter((f) => next.changed.includes(f) || back.some((b) => b === f));
    const details = { currency: line.currency, changed, ...(back.length ? { calculated: back } : {}) };
    const action = changed.every((f) => f === 'carrierCost') ? SETTLEMENT_ACTIONS.CARRIER_COST_EDITED : SETTLEMENT_ACTIONS.AMOUNTS_EDITED;
    await this.event(tx, s, user, action, why, { lineId: line.id, ...details, before, after: next.after }, line.id);
    await recordFinanceAudit(tx, user, {
      action: FINANCE_AUDIT_ACTIONS.SETTLEMENT_LINE_AMOUNTS_EDITED,
      resourceType: 'settlement_line',
      resourceId: line.id,
      companyId: s.companyId,
      reason: why,
      before: { ...before, settlementId: s.id, settlementNumber: s.number },
      after: { ...next.after, ...details, settlementId: s.id, settlementNumber: s.number },
    });
  }

  /**
   * FIN-0104: re-reads every sourced line. Draft: the line follows its source (an edited shipping fee
   * is kept). Issued: nothing changes by itself; a difference is flagged for review. A line whose item
   * is no longer eligible, or whose COD is no longer Available with the same amount, is flagged.
   */
  async refresh(user: AuthPrincipal, id: string) {
    return this.mutate(user, id, async (tx, s) => {
      await this.reviewSources(tx, s, user);
      if (s.status === 'draft') await syncOrderEditCorrections(tx, user, s);
    });
  }

  /** FIN-0104: an Issued line flagged for review takes its source's current amounts, with a reason. */
  async applySourceChange(user: AuthPrincipal, id: string, lineId: string, reason: string) {
    return this.mutate(user, id, async (tx, s) => {
      const why = validReason(reason);
      if (!why) throw new BadRequestException(SETTLEMENT_REASON_MESSAGE);
      const line = await this.activeLine(tx, s, lineId);
      const item = await this.currentItem(tx, s.companyId, line);
      if (!item.ok) throw new InvalidStateException(`${item.problem}. Remove the line instead.`);
      const before = lineMoney(line);
      const rate = s.newSypPerUsd ?? (item.item.carrierCostLira ? rateInUse(s, await liveRate(tx, s)).newSypPerUsd : null);
      const a = this.amountsFor(item.item, rate, line);
      await tx.settlementLine.update({
        where: { id: line.id },
        data: { ...a.data, sourceChangedAt: null, sourceChange: null },
      });
      await this.event(tx, s, user, SETTLEMENT_ACTIONS.LINE_REFRESHED, why, { lineId: line.id, before, after: a.money }, line.id);
    });
  }

  /**
   * D-174: a special exchange rate for one draft, or null to follow the global one again. Every lira fee is counted
   * again; no other settlement and no global setting is touched. From here `rateInUse` alone says which rate counts.
   */
  async setRate(user: AuthPrincipal, id: string, dto: SettlementRateDto) {
    if (!canSeeDollars(user)) throw new ForbiddenException('This action requires super admin access.');
    const special = dto.newSypPerUsd === null ? null : parseTypedRate(dto.newSypPerUsd);
    return this.mutate(user, id, async (tx, s) => {
      if (s.status !== 'draft') {
        throw new InvalidStateException(
          'The exchange rate of an issued settlement cannot change. Cancel it and build a new one. / لا يتغير سعر صرف تسوية صادرة. ألغِها وابنِ تسوية جديدة.',
        );
      }
      if (special ? s.ownSypPerUsd?.eq(special) : !s.ownSypPerUsd) return;
      const globalRate = await activeNewSypPerUsd(tx);
      if (!special && !globalRate) throw new NoUsableRateException();
      if (special && globalRate && !dto.confirmBigChange && isBigChange(globalRate, special)) throw askBeforeBigChange(globalRate, special);
      const hasLira = (await currenciesOn(tx, s.id)).has('SYP_NEW');
      // Without SYP orders a draft at the global rate keeps no rate, like one that was just built.
      const next = special ?? (hasLira ? globalRate : null);
      await tx.settlement.update({ where: { id: s.id }, data: { ownSypPerUsd: special, newSypPerUsd: next } });
      await this.reviewSources(tx, { ...s, ownSypPerUsd: special }, user, globalRate, { logRate: false });
      const from = s.newSypPerUsd?.toString() ?? null;
      const to = next?.toString() ?? null;
      await this.event(tx, s, user, SETTLEMENT_ACTIONS.SPECIAL_RATE_CHANGED, null, { from, to, special: special !== null });
      await this.audit(tx, user, FINANCE_AUDIT_ACTIONS.SETTLEMENT_SPECIAL_RATE_CHANGED, s, null, { newSypPerUsd: from, special: s.ownSypPerUsd !== null }, { newSypPerUsd: to, special: special !== null });
    });
  }

  /**
   * FIN-0098: Draft -> Issued (the client sees it from now on). D-173: with lira orders the person sends the rate and the
   * lira total they read. The same as now: the rate is fixed on the settlement. Not the same: nothing is saved.
   */
  async issue(user: AuthPrincipal, id: string, seen: IssueSettlementDto = {}) {
    return this.mutate(user, id, async (tx, s) => {
      if (s.status !== 'draft') throw new InvalidStateException('Only a Draft settlement can be issued.');
      const currencies = await currenciesOn(tx, s.id);
      if (!currencies.size) throw new InvalidStateException('Add at least one line before issuing.');
      const hasLira = currencies.has('SYP_NEW');
      if (hasLira && !(seen.expectedNetSyp && seen.expectedRate)) {
        throw new BadRequestException('Open the Issue window and check the SYP amount first. / افتح نافذة الإصدار وراجع مبلغ الليرة السورية أولاً.');
      }
      const globalRate = hasLira ? await activeNewSypPerUsd(tx) : null;
      const rate = hasLira ? rateInUse(s, globalRate).newSypPerUsd : null;
      if (hasLira && !rate) throw new NoUsableRateException();
      const flagged = await this.reviewSources(tx, s, user, globalRate);
      if (flagged > 0) {
        throw new SourcesChangedException(
          `${flagged} line(s) need review before issuing (their source changed). Press "Check sources", then "Remove" or "Apply source change" on the marked line. / ${flagged} سطر يحتاج إلى مراجعة قبل الإصدار (تغيّر المصدر). اضغط "فحص المصادر"، ثم "إزالة" أو "تطبيق تغيير المصدر" على السطر المعلّم.`,
        );
      }
      const { net, netSyp } = await recomputeSettlementTotals(tx, s.id);
      const now = new Date();
      let fixed: Pick<Prisma.SettlementUpdateInput, 'newSypPerUsd' | 'rateSource' | 'rateFixedAt'> = {};
      if (rate) {
        if (!rate.eq(seen.expectedRate!) || !netSyp.eq(seen.expectedNetSyp!)) {
          throw new SettlementRateChangedException({ newSypPerUsd: rate.toString(), netSyp: netSyp.toFixed(0) });
        }
        fixed = { newSypPerUsd: rate, rateSource: s.ownSypPerUsd ? 'settlement' : s.globalRateSource, rateFixedAt: now };
      }
      await tx.settlement.update({ where: { id: s.id }, data: { status: 'issued', issuedAt: now, issuedBy: user.id, ...fixed } });
      const amounts = { net: net.toFixed(2), ...(rate ? { netSyp: netSyp.toFixed(0), newSypPerUsd: rate.toString() } : {}) };
      // Q-36 (D-104): the client is told in the app, in the same transaction. D-180: each currency with its own amount.
      const nets = [{ currency: 'SYP_NEW' as const, net: netSyp }, { currency: 'USD' as const, net }].filter((n) => currencies.has(n.currency));
      await notifyClient(tx, s, 'issued', nets);
      await this.event(tx, s, user, SETTLEMENT_ACTIONS.ISSUED, null, amounts);
      await this.audit(tx, user, FINANCE_AUDIT_ACTIONS.SETTLEMENT_STATUS_CHANGED, s, null, { status: 'draft' }, { status: 'issued', ...amounts });
    }, { skipTotals: true });
  }

  /**
   * FIN-0098 / FIN-0105, D-175: one currency of an Issued settlement is paid, with its own reference. In the same
   * transaction every COD of that currency becomes `settled` with the settlement link; the database then refuses any
   * change to that currency's lines, totals and CODs (D-010, I-02). When no other currency is open the settlement
   * becomes Settled.
   */
  async settle(user: AuthPrincipal, id: string, dto: SettleDto) {
    const reference = dto.paymentReference?.trim();
    if (!reference) throw new BadRequestException('Enter the payment reference. / أدخل مرجع الدفع.');
    return this.mutate(user, id, async (tx, s) => {
      if (s.status !== 'issued') throw new InvalidStateException('Only an Issued settlement can be settled.');
      const all = await currenciesOn(tx, s.id);
      const open = [...all].filter((currency) => !isLinePaid({ currency }, s));
      const currency = dto.currency ? CURRENCY_OF[dto.currency] : open[0];
      if (!dto.currency && open.length > 1) {
        throw new BadRequestException('Choose which currency was paid, SYP or USD. / اختر العملة المدفوعة: الليرة السورية أو الدولار.');
      }
      if (!currency || !open.includes(currency)) {
        const paid = currency && all.has(currency);
        const name = dto.currency ?? '';
        throw new InvalidStateException(
          paid
            ? `The ${name} part of this settlement is already paid. / ${PART_AR[currency]} من هذه التسوية مدفوع مسبقاً.`
            : `This settlement has no open ${name} lines to pay. / لا توجد في هذه التسوية سطور مفتوحة للدفع بهذه العملة.`,
        );
      }
      // The last payment closes the whole settlement, so a free line of the other currency is looked at too (D-188).
      const flagged = await this.reviewSources(tx, s, user, undefined, open.length === 1 ? {} : { currency });
      if (flagged > 0) {
        throw new SourcesChangedException(
          `${flagged} line(s) need review before settling (their source changed). Press "Check sources", then "Remove" or "Apply source change" on the marked line. / ${flagged} سطر يحتاج إلى مراجعة قبل الدفع (تغيّر المصدر). اضغط "فحص المصادر"، ثم "إزالة" أو "تطبيق تغيير المصدر" على السطر المعلّم.`,
        );
      }
      const totals = await recomputeSettlementTotals(tx, s.id);
      const now = new Date();
      const lira = currency === 'SYP_NEW';
      const paidNow = lira
        ? { sypPaymentReference: reference, sypPaidAt: now, sypPaidBy: user.id }
        : { usdPaymentReference: reference, usdPaidAt: now, usdPaidBy: user.id };
      await tx.settlement.update({ where: { id: s.id }, data: paidNow });
      const codSettled = await this.settleCods(tx, s, user, currency, now);
      const net = lira ? totals.netSyp.toFixed(0) : totals.net.toFixed(2);
      await notifyClient(tx, s, 'settled', [{ currency, net: lira ? totals.netSyp : totals.net }], reference, all.size > 1);
      if (all.size > 1) {
        const paid = { currency, paymentReference: reference, net, codSettled };
        await this.event(tx, s, user, SETTLEMENT_ACTIONS.CURRENCY_PAID, null, paid);
        await this.audit(tx, user, FINANCE_AUDIT_ACTIONS.SETTLEMENT_CURRENCY_PAID, s, null, null, paid);
      }
      if (open.length === 1) await this.close(tx, { ...s, ...paidNow }, user, all, totals, now, all.size > 1 ? {} : { codSettled });
    }, { skipTotals: true });
  }

  /** FIN-0105: every COD of a currency that was paid becomes `settled`, with the settlement link. Returns how many. */
  private async settleCods(tx: Tx, s: LockedSettlement, user: AuthPrincipal, currency: OrderCurrency, now: Date): Promise<number> {
    const lines = await tx.settlementLine.findMany({
      where: { settlementId: s.id, currency, removedAt: null, codRecordId: { not: null } },
      select: { codRecordId: true },
    });
    for (const { codRecordId } of lines) {
      const rec = await tx.codRecord.update({
        where: { id: codRecordId! },
        data: { status: CodRecordStatus.settled, settlementId: s.id, settledAt: now, settledBy: user.id },
      });
      await tx.omsOrder.update({ where: { id: rec.omsOrderId }, data: { codStatus: legacyOrderCodStatus(CodRecordStatus.settled) } });
      await tx.omsOrderEvent.create({
        data: {
          omsOrderId: rec.omsOrderId,
          companyId: rec.companyId,
          eventType: 'cod.status_changed',
          createdBy: user.id,
          payload: { from: 'available', to: 'settled', codRecordId: rec.id, settlementId: s.id, settlementNumber: s.number },
        },
      });
    }
    return lines.length;
  }

  /** D-175, D-188: a line was removed or became free, and everything that is left is paid already. */
  private async closeWhenPaid(tx: Tx, s: LockedSettlement, user: AuthPrincipal, totals: Pick<Settlement, 'net' | 'netSyp'>): Promise<void> {
    if (s.status !== 'issued' || (!s.sypPaidAt && !s.usdPaidAt)) return;
    const left = await currenciesOn(tx, s.id);
    if ([...left].every((currency) => isLinePaid({ currency }, s))) await this.close(tx, s, user, left, totals, new Date());
  }

  /**
   * D-175: every currency on the settlement is paid, so it becomes Settled. D-188: free dollar lines, which nobody pays,
   * are closed with it under the same reference: the database settles nothing while a currency on it is open.
   */
  private async close(
    tx: Tx,
    s: LockedSettlement,
    user: AuthPrincipal,
    currencies: Set<OrderCurrency>,
    totals: Pick<Settlement, 'net' | 'netSyp'>,
    now: Date,
    more: Record<string, unknown> = {},
  ) {
    const payments = [
      { currency: 'SYP_NEW' as const, payment: payment(s.sypPaymentReference, s.sypPaidAt) },
      { currency: 'USD' as const, payment: payment(s.usdPaymentReference, s.usdPaidAt) },
    ];
    const paymentReference = joinedReference(payments.filter((p) => currencies.has(p.currency)));
    const freeDollars =
      !currencies.has('USD') && !s.usdPaidAt && (await tx.settlementLine.count({ where: { settlementId: s.id, removedAt: null, currency: 'USD' } })) > 0;
    await tx.settlement.update({
      where: { id: s.id },
      data: {
        status: 'settled',
        settledAt: now,
        settledBy: user.id,
        paymentReference,
        ...(freeDollars ? { usdPaymentReference: paymentReference, usdPaidAt: now, usdPaidBy: user.id } : {}),
      },
    });
    if (freeDollars) await this.settleCods(tx, s, user, 'USD', now);
    const details = {
      paymentReference,
      net: totals.net.toFixed(2),
      ...(currencies.has('SYP_NEW') ? { netSyp: totals.netSyp.toFixed(0) } : {}),
    };
    await this.event(tx, s, user, SETTLEMENT_ACTIONS.SETTLED, null, { ...details, ...more });
    await this.audit(tx, user, FINANCE_AUDIT_ACTIONS.SETTLEMENT_STATUS_CHANGED, s, null, { status: 'issued' }, { status: 'settled', ...details });
  }

  /** FIN-0100: a Draft or Issued settlement is cancelled with a reason; its lines are freed. */
  async cancel(user: AuthPrincipal, id: string, reason: string) {
    return this.mutate(user, id, async (tx, s) => {
      const why = validReason(reason);
      if (!why) throw new BadRequestException(SETTLEMENT_REASON_MESSAGE);
      const paid = (['SYP_NEW', 'USD'] as const).find((currency) => isLinePaid({ currency }, s));
      if (paid) {
        throw new InvalidStateException(
          `The ${currencyLabel(paid)} part of this settlement is paid, so the settlement cannot be cancelled. / ${PART_AR[paid]} من هذه التسوية مدفوع، لذلك لا يمكن إلغاء التسوية.`,
        );
      }
      const now = new Date();
      await tx.settlementLine.updateMany({
        where: { settlementId: s.id, removedAt: null },
        data: { removedAt: now, removedBy: user.id, removeReason: `Settlement cancelled: ${why}` },
      });
      await recomputeSettlementTotals(tx, s.id);
      await tx.settlement.update({
        where: { id: s.id },
        data: { status: 'cancelled', cancelledAt: now, cancelledBy: user.id, cancelReason: why },
      });
      await this.event(tx, s, user, SETTLEMENT_ACTIONS.CANCELLED, why, null);
      await this.audit(tx, user, FINANCE_AUDIT_ACTIONS.SETTLEMENT_STATUS_CHANGED, s, why, { status: s.status }, { status: 'cancelled' });
    }, { skipTotals: true });
  }

  // ------------------------------------------------------------------ helpers

  /** Locks the settlement, checks it may change, runs `fn`, recomputes the totals, returns the detail. */
  private async mutate(
    user: AuthPrincipal,
    id: string,
    fn: (tx: Tx, s: LockedSettlement) => Promise<void>,
    opts: { skipTotals?: boolean } = {},
  ) {
    assertSettlementsEnabled();
    assertFinanceLevel(user, 'write');
    try {
      return await withTenantRls(this.prisma, user, async (tx) => {
        const locked = await tx.$queryRaw<LockedSettlement[]>`
          SELECT id, company_id AS "companyId", number, status::text AS status,
                 syp_paid_at AS "sypPaidAt", syp_payment_reference AS "sypPaymentReference",
                 usd_paid_at AS "usdPaidAt", usd_payment_reference AS "usdPaymentReference",
                 new_syp_per_usd AS "newSypPerUsd", own_syp_per_usd AS "ownSypPerUsd", rate_fixed_at AS "rateFixedAt",
                 (SELECT rate_mode FROM money_settings WHERE id = 'default') AS "globalRateSource"
          FROM settlements WHERE id = ${id}::uuid FOR UPDATE`;
        const s = locked[0];
        if (!s) throw new NotFoundException('Settlement not found.');
        this.companyAccess.validateResourceOwnership(user, s);
        if (!isEditable(s.status)) {
          throw new InvalidStateException(
            s.status === 'settled'
              ? 'This settlement is Settled and can never change. Correct it with a correction line in the next settlement.'
              : 'This settlement is cancelled and cannot change.',
          );
        }
        await fn(tx, s);
        if (!opts.skipTotals) await this.closeWhenPaid(tx, s, user, await recomputeSettlementTotals(tx, s.id));
        return this.detail(tx, user, s.id);
      });
    } catch (err) {
      if (err instanceof SourcesChangedException) await this.markChangedLines(user, id);
      throw mapDbError(err);
    }
  }

  /** D-173: the refusal undid the marks with everything else, so they are saved on their own: the page shows which line changed. */
  private async markChangedLines(user: AuthPrincipal, id: string): Promise<void> {
    try {
      await this.mutate(user, id, async (tx, s) => void (await this.reviewSources(tx, s, user)));
    } catch {
      // Somebody issued, paid or cancelled it in between. The refusal itself is still the answer.
    }
  }

  private reasonFor(status: SettlementStatus, reason?: string | null): string | null {
    const why = validReason(reason);
    if (reasonRequired(status) && !why) {
      throw new BadRequestException(`This settlement is Issued (the client sees it): ${SETTLEMENT_REASON_MESSAGE}`);
    }
    return why;
  }

  private nonZeroAmount(raw: number | string, currency: OrderCurrency = 'USD'): Prisma.Decimal {
    const text = String(raw ?? '').trim();
    if (!/^-?\d+(\.\d{1,2})?$/.test(text)) throw new BadRequestException('Enter an amount like 12.50 or -12.50 (at most 2 decimals).');
    const v = toDecimal(text);
    assertWholeLiraAmount(currency, 'amount', v.toNumber());
    if (v.isZero()) throw new BadRequestException('The amount cannot be 0.');
    return v;
  }

  private async activeLine(tx: Tx, s: LockedSettlement, lineId: string): Promise<LineWithCod> {
    const line = await tx.settlementLine.findFirst({ where: { id: lineId, settlementId: s.id, removedAt: null }, include: WITH_COD_ORDER });
    if (!line) throw new NotFoundException('Line not found on this settlement.');
    assertPartOpen(line, s);
    return line;
  }

  /**
   * FIN-0104 + D-143: the source's amounts, with an edited shipping fee and the overrides kept. D-170: a line
   * that takes the COD of its order also takes the COD record, so the payment settles it. D-172: the dollar fees of a
   * lira item are in lira here, with the exact dollars beside them. D-176: a typed amount has no dollar price.
   */
  private amountsFor(
    item: EligibleItem,
    newSypPerUsd: Prisma.Decimal | null,
    keep?: TypedAmounts,
  ) {
    const own = lineMoneyFor(item, newSypPerUsd);
    const v = itemAmountsWithOverrides({ ...own, carrierCost: itemCostInUsd(item, newSypPerUsd) }, keep);
    const a = lineAmounts(v);
    const priceOf = (f: 'shippingFee' | 'fulfillmentFee' | 'subscriptionFee') => (keep && isTyped(keep, f) ? null : own[`${f}Usd`]);
    return {
      data: {
        codAmount: a.codAmount,
        fulfillmentFee: a.fulfillmentFee,
        shippingFee: a.shippingFee,
        codFee: a.codFee,
        subscriptionFee: a.subscriptionFee,
        shippingFeeUsd: priceOf('shippingFee'),
        fulfillmentFeeUsd: priceOf('fulfillmentFee'),
        subscriptionFeeUsd: priceOf('subscriptionFee'),
        net: a.net,
        carrierCost: v.carrierCost == null ? null : roundMoney(v.carrierCost),
        ruleSnapshot: item.ruleSnapshot as Prisma.InputJsonValue,
        description: item.description,
        ...(item.codRecordId ? { codRecordId: item.codRecordId } : {}),
      },
      money: {
        codAmount: a.codAmount.toFixed(2),
        fulfillmentFee: a.fulfillmentFee.toFixed(2),
        shippingFee: a.shippingFee.toFixed(2),
        codFee: a.codFee.toFixed(2),
        subscriptionFee: a.subscriptionFee.toFixed(2),
        net: a.net.toFixed(2),
      },
    };
  }

  /** FIN-0214: the order keeps a shipping fee changed on a settlement (manual override). */
  private async syncOrderShippingFee(tx: Tx, s: LockedSettlement, orderId: string, fee: Prisma.Decimal) {
    const order = await tx.omsOrder.findFirst({
      where: { id: orderId, companyId: s.companyId },
      select: { id: true, shippingFee: true },
    });
    if (!order) return;
    await tx.omsOrder.update({
      where: { id: order.id },
      data: {
        shippingFee: fee,
        clientShippingRateAppliedAt: new Date(),
        clientShippingRateBreakdown: {
          manualOverride: true,
          source: 'settlement',
          settlementId: s.id,
          previousFee: order.shippingFee?.toString() ?? null,
          newFee: fee.toFixed(2),
        },
      },
    });
  }

  /**
   * D-143: a COD changed on the settlement. Like a manual correction (FIN-0049): one COD adjustment of
   * the difference, the order event `cod.adjustment_created` and the finance audit `COD_ADJUSTED`, with
   * the reason; the order's COD follows (`codAmountManual`, as D-142). 0 is allowed (D-142). Q-04 does not
   * apply: the edit is made on the settlement itself, so the line and the COD stay in step.
   */
  private async correctCod(tx: Tx, s: LockedSettlement, line: SettlementLine, amount: Prisma.Decimal, why: string, user: AuthPrincipal) {
    const cod = line.codRecordId
      ? await tx.codRecord.findUnique({ where: { id: line.codRecordId }, include: { adjustments: { select: { amount: true } } } })
      : null;
    if (!cod || cod.companyId !== s.companyId) throw new BadRequestException('This line has no COD.');
    if (cod.status !== CodRecordStatus.available) {
      throw new InvalidStateException(`The COD is now ${cod.status}; only an Available COD is changed here. Remove the line instead.`);
    }
    const current = cod.adjustments.reduce((sum, a) => sum.plus(a.amount), cod.originalAmount);
    const diff = amount.minus(current);
    if (!diff.isZero()) {
      await tx.codAdjustment.create({ data: { codRecordId: cod.id, amount: diff, reason: why, createdBy: user.id } });
      await tx.omsOrderEvent.create({
        data: {
          omsOrderId: cod.omsOrderId,
          companyId: cod.companyId,
          eventType: 'cod.adjustment_created',
          createdBy: user.id,
          payload: { amount: diff.toFixed(2), reason: why, manual: true, settlementId: s.id, settlementNumber: s.number },
        },
      });
      await recordFinanceAudit(tx, user, {
        action: FINANCE_AUDIT_ACTIONS.COD_ADJUSTED,
        resourceType: 'cod_record',
        resourceId: cod.id,
        companyId: cod.companyId,
        reason: why,
        before: { currentAmount: current.toFixed(2) },
        after: { currentAmount: amount.toFixed(2), adjustment: diff.toFixed(2), kind: 'settlement_edit', settlementId: s.id },
      });
    }
    await tx.omsOrder.update({ where: { id: cod.omsOrderId }, data: { codAmount: amount, codAmountManual: true } });
  }

  private async insertSourcedLine(tx: Tx, s: Omit<LockedSettlement, 'globalRateSource'>, item: EligibleItem, user: AuthPrincipal, newSypPerUsd: Prisma.Decimal | null) {
    if (!SOURCED_LINE_TYPES.includes(item.lineType)) throw new BadRequestException('Unknown item type.');
    if (item.codRecordId) {
      const cod = await tx.codRecord.findUnique({ where: { id: item.codRecordId } });
      if (!cod || cod.companyId !== s.companyId || cod.status !== CodRecordStatus.available) {
        throw new InvalidStateException('Only an Available COD of this client can be settled.');
      }
    }
    const a = this.amountsFor(item, newSypPerUsd);
    return tx.settlementLine.create({
      data: {
        settlementId: s.id,
        companyId: s.companyId,
        currency: item.currency,
        ...(item.lateCod
          ? { lineType: 'correction' as const, correctsLineId: item.lateCod.paidLineId, reason: lateCodReason(item.lateCod.settlementNumber) }
          : { lineType: item.lineType, sourceType: item.sourceType, sourceId: item.sourceId }),
        occurredAt: item.occurredAt,
        createdBy: user.id,
        ...a.data,
      },
    });
  }

  /** The current state of a sourced line's item and COD, or why it can no longer be settled as it is. */
  private async currentItem(
    tx: Tx,
    companyId: string,
    line: LineWithCod,
    resolved?: Map<string, EligibleItem | null>,
  ): Promise<{ ok: true; item: EligibleItem } | { ok: false; problem: string }> {
    if (line.codRecordId) {
      const cod = await tx.codRecord.findUnique({
        where: { id: line.codRecordId },
        include: { adjustments: { select: { amount: true } } },
      });
      if (!cod || cod.status !== CodRecordStatus.available) {
        return { ok: false, problem: `The COD is now ${cod?.status ?? 'missing'}` };
      }
    }
    const ref = itemRefOf(line);
    const item = !ref ? null : resolved ? resolved.get(refKey(ref)) ?? null : await this.source.resolve(companyId, ref, tx);
    if (!item || isLateCodLine(line) !== !!item.lateCod) return { ok: false, problem: 'The item is no longer eligible' };
    return { ok: true, item };
  }

  /**
   * FIN-0104: Draft lines follow their source; Issued lines are flagged. Returns the number of lines
   * still flagged afterwards. D-172: the lira lines of a draft follow the rate too; without a rate they keep
   * their last amounts. D-173: after that they stay at the fixed rate. `globalRate`: when the caller has read it already.
   * `logRate`: false when the caller writes the history of the rate itself. `currency`: only its lines; a paid one is
   * never looked at again (D-175).
   */
  private async reviewSources(
    tx: Tx,
    s: LockedSettlement,
    user: AuthPrincipal,
    globalRate?: Prisma.Decimal | null,
    { logRate = true, currency }: { logRate?: boolean; currency?: OrderCurrency } = {},
  ): Promise<number> {
    const lines = await tx.settlementLine.findMany({
      where: {
        settlementId: s.id,
        removedAt: null,
        currency: { in: (currency ? [currency] : (['SYP_NEW', 'USD'] as const)).filter((c) => !isLinePaid({ currency: c }, s)) },
        OR: [{ lineType: { in: SOURCED_LINE_TYPES } }, { lineType: 'correction', codRecordId: { not: null } }],
      },
      include: WITH_COD_ORDER,
    });
    let flagged = 0;
    // D-176: a draft whose only lira is a custom line follows the rate too, or it could never be issued.
    const hasLira = lines.some(isLira) || (!!s.newSypPerUsd && (await currenciesOn(tx, s.id)).has('SYP_NEW'));
    const rate = hasLira ? rateInUse(s, globalRate === undefined ? await liveRate(tx, s) : globalRate).newSypPerUsd : null;
    const rateMoved = !!rate && !s.newSypPerUsd?.eq(rate);
    const resolved = await this.resolveAll(
      s.companyId,
      lines.flatMap((l) => itemRefOf(l) ?? []),
      tx,
    );
    // D-183: a dollar order whose carrier asks lira needs a rate too; it moves no amount of the client.
    const costRate =
      rate ?? (s.status === 'draft' && [...resolved.values()].some((i) => i?.carrierCostLira) ? rateInUse(s, globalRate ?? (await activeNewSypPerUsd(tx))).newSypPerUsd : null);
    for (const line of lines) {
      const now = await this.currentItem(tx, s.companyId, line, resolved);
      if (!now.ok) {
        flagged += 1;
        if (line.sourceChange !== now.problem) {
          await tx.settlementLine.update({ where: { id: line.id }, data: { sourceChangedAt: new Date(), sourceChange: now.problem } });
        }
        continue;
      }
      if (isLira(line) && !rate) continue;
      const next = this.amountsFor(now.item, costRate, line);
      // Without a rate a lira cost cannot be counted again: the one that is there stays.
      if (now.item.carrierCostLira && !costRate) next.data.carrierCost = line.carrierCost;
      const differs = (money: object) => JSON.stringify(money) !== JSON.stringify(lineMoney(line));
      if (!differs(next.money)) {
        // D-170: a line that took the COD amount before D-170 did not take the COD itself.
        const link = !line.codRecordId && now.item.codRecordId ? { codRecordId: now.item.codRecordId } : null;
        const usd = newDollarPrices(line, next.data);
        // D-183: a draft follows the carrier's cost; after issuing it stays, so the profit stays too.
        const cost = s.status === 'draft' && line.carrierCost?.toFixed(2) !== next.data.carrierCost?.toFixed(2) ? { carrierCost: next.data.carrierCost } : null;
        if (line.sourceChangedAt || link || usd || cost) {
          await tx.settlementLine.update({ where: { id: line.id }, data: { sourceChangedAt: null, sourceChange: null, ...link, ...usd, ...cost } });
        }
        continue;
      }
      if (s.status === 'draft') {
        // `updateMany`: one statement a line, so a new rate on 100 lines stays under a second.
        await tx.settlementLine.updateMany({ where: { id: line.id }, data: { ...next.data, sourceChangedAt: null, sourceChange: null } });
        // The rate has one entry for the whole draft (below); a line has its own when the order changed.
        if (rateMoved && s.newSypPerUsd && isLira(line) && !differs(this.amountsFor(now.item, s.newSypPerUsd, line).money)) continue;
        await this.event(tx, s, user, SETTLEMENT_ACTIONS.LINE_REFRESHED, 'Source changed (draft refresh)', {
          lineId: line.id,
          before: lineMoney(line),
          after: next.money,
        }, line.id);
      } else {
        flagged += 1;
        const problem = `The amounts changed (net ${lineMoney(line).net} -> ${next.money.net})`;
        if (line.sourceChange !== problem) {
          await tx.settlementLine.update({ where: { id: line.id }, data: { sourceChangedAt: new Date(), sourceChange: problem } });
        }
      }
    }
    if (rateMoved && s.status === 'draft') {
      await tx.settlement.update({ where: { id: s.id }, data: { newSypPerUsd: rate } });
      if (s.newSypPerUsd && logRate) {
        await this.event(tx, s, user, SETTLEMENT_ACTIONS.RATE_CHANGED, null, { from: s.newSypPerUsd.toString(), to: rate.toString() });
      }
    }
    return flagged;
  }

  /** D-107: one eligibility read for many items when the source supports it, else one per item. */
  private async resolveAll(companyId: string, refs: EligibleItemRef[], tx: Tx): Promise<Map<string, EligibleItem | null>> {
    if (!refs.length) return new Map();
    if (this.source.resolveMany) return this.source.resolveMany(companyId, refs, tx);
    const out = new Map<string, EligibleItem | null>();
    for (const r of refs) out.set(refKey(r), await this.source.resolve(companyId, r, tx));
    return out;
  }

  private async event(
    tx: Tx,
    s: { id: string; companyId: string },
    user: AuthPrincipal,
    action: string,
    reason: string | null,
    details: Record<string, unknown> | null,
    lineId?: string,
  ) {
    await tx.settlementEvent.create({
      data: {
        settlementId: s.id,
        companyId: s.companyId,
        lineId: lineId ?? null,
        action,
        reason,
        details: (details ?? undefined) as Prisma.InputJsonValue | undefined,
        actorId: user.id,
      },
    });
  }

  private async audit(
    tx: Tx,
    user: AuthPrincipal,
    action: FinanceAuditAction,
    s: { id: string; companyId: string },
    reason: string | null,
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null,
  ) {
    await recordFinanceAudit(tx, user, { action, resourceType: 'settlement', resourceId: s.id, companyId: s.companyId, reason, before, after });
  }
}

type LockedSettlement = {
  id: string;
  companyId: string;
  number: string;
  status: SettlementStatus;
  /** How the global rate is set now: 'manual' or 'api'. */
  globalRateSource: string | null;
} & Pick<
  Settlement,
  | 'newSypPerUsd'
  | 'ownSypPerUsd'
  | 'rateFixedAt'
  | 'sypPaidAt'
  | 'sypPaymentReference'
  | 'usdPaidAt'
  | 'usdPaymentReference'
>;

const CURRENCY_OF = { SYP: 'SYP_NEW', USD: 'USD' } as const;
const PART_AR: Record<OrderCurrency, string> = { SYP_NEW: 'قسم الليرة السورية', USD: 'قسم الدولار' };

/** Issuing or paying is refused because the source of a line changed. */
class SourcesChangedException extends InvalidStateException {}

/** The global rate, not read when the settlement has a fixed one. */
const liveRate = async (tx: Tx, s: Pick<Settlement, 'rateFixedAt'>) => (s.rateFixedAt ? null : activeNewSypPerUsd(tx));

/** D-175: a paid currency never changes again, while the other one still can. */
function assertPartOpen(line: { currency: string }, s: PaidDates): void {
  if (!isLinePaid(line, s)) return;
  const currency = lineCurrency(line);
  throw new InvalidStateException(
    `The ${currencyLabel(currency)} part of this settlement is paid and can never change. Correct it in the next settlement. / ${PART_AR[currency]} من هذه التسوية مدفوع ولا يتغير أبداً. صحّحه في التسوية التالية.`,
  );
}

/** The parts of a settlement, each paid on its own. D-188: free dollar lines beside lira are no part. */
async function currenciesOn(tx: Tx, settlementId: string): Promise<Set<OrderCurrency>> {
  const lines = await tx.settlementLine.findMany({ where: { settlementId, removedAt: null }, select: MONEY_OF_LINE });
  return new Set(lines.map(partOfLine(lines)));
}

/** D-174: the history names the person who chose a special rate. */
async function withRateAuthors(tx: Tx, events: SettlementEvent[]): Promise<Array<SettlementEvent & { actorName?: string }>> {
  const byRate = (e: SettlementEvent) => e.action === SETTLEMENT_ACTIONS.SPECIAL_RATE_CHANGED;
  const ids = [...new Set(events.filter(byRate).flatMap((e) => e.actorId ?? []))];
  if (!ids.length) return events;
  const people = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } });
  const names = new Map(people.map((p) => [p.id, p.fullName]));
  return events.map((e) => (byRate(e) ? { ...e, actorName: names.get(e.actorId ?? '') } : e));
}

const isLira = (x: { currency: string }): boolean => lineCurrency(x) === 'SYP_NEW';

/** An item of the "ready to settle" list as its line would be: a fee the order does not have stays empty. */
function withLiraFees(item: EligibleItem, newSypPerUsd: Prisma.Decimal | null): EligibleItem {
  const m = lineMoneyFor(item, newSypPerUsd);
  const fee = (key: 'shippingFee' | 'fulfillmentFee' | 'subscriptionFee') => (item[key] === undefined ? {} : { [key]: m[key].toFixed(0) });
  return { ...item, ...fee('shippingFee'), ...fee('fulfillmentFee'), ...fee('subscriptionFee') };
}

const itemCostInUsd = (i: EligibleItem, newSypPerUsd: Prisma.Decimal | null) =>
  costInUsd({ usd: i.carrierCost == null ? null : String(i.carrierCost), lira: i.carrierCostLira ?? null }, newSypPerUsd);

/** The item as people read it: one carrier cost, in dollars. */
function withCostInDollars(item: EligibleItem, newSypPerUsd: Prisma.Decimal | null): EligibleItem {
  const { carrierCostLira: _l, ...rest } = item;
  return { ...rest, carrierCost: itemCostInUsd(item, newSypPerUsd) };
}

const leftOutWithoutRate = (i: EligibleItem): LeftOutItem => ({
  sourceType: i.sourceType,
  sourceId: i.sourceId,
  code: 'no_rate',
  description: i.description,
  reason: NO_RATE_TEXT,
});

/** A settlement that was issued without a rate can never take lira. */
function assertTakesLira(s: LockedSettlement): void {
  if (s.status !== 'issued' || s.rateFixedAt) return;
  throw new InvalidStateException(
    'This settlement is issued in dollars. SYP orders go on the next settlement. / صدرت هذه التسوية بالدولار. تضاف طلبات الليرة السورية إلى التسوية التالية.',
  );
}

type DollarPrices = Pick<SettlementLine, 'shippingFeeUsd' | 'fulfillmentFeeUsd' | 'subscriptionFeeUsd'>;

/** The dollar prices behind the same lira amounts, when they are not the ones the line has. */
function newDollarPrices(line: DollarPrices, next: DollarPrices): DollarPrices | null {
  const { shippingFeeUsd, fulfillmentFeeUsd, subscriptionFeeUsd } = next;
  const text = (p: DollarPrices) => [p.shippingFeeUsd, p.fulfillmentFeeUsd, p.subscriptionFeeUsd].map((v) => v?.toFixed(2) ?? null).join();
  return text(line) === text(next) ? null : { shippingFeeUsd, fulfillmentFeeUsd, subscriptionFeeUsd };
}

const WITH_COD_ORDER = { codRecord: { select: { omsOrderId: true } } } satisfies Prisma.SettlementLineInclude;
type LineWithCod = SettlementLine & { codRecord: { omsOrderId: string } | null };

/** The eligible item a line follows; the COD of a later delivery (D-170) follows its order. */
function itemRefOf(line: LineWithCod): EligibleItemRef | null {
  if (isLateCodLine(line)) return line.codRecord ? { sourceType: 'oms_order', sourceId: line.codRecord.omsOrderId } : null;
  return line.sourceType && line.sourceId ? { sourceType: line.sourceType as EligibleItemRef['sourceType'], sourceId: line.sourceId } : null;
}

function lineMoney(l: Pick<SettlementLine, 'codAmount' | 'fulfillmentFee' | 'shippingFee' | 'codFee' | 'subscriptionFee' | 'net'>) {
  return {
    codAmount: l.codAmount.toFixed(2),
    fulfillmentFee: l.fulfillmentFee.toFixed(2),
    shippingFee: l.shippingFee.toFixed(2),
    codFee: l.codFee.toFixed(2),
    subscriptionFee: l.subscriptionFee.toFixed(2),
    net: l.net.toFixed(2),
  };
}

type MoneyFields = 'net' | 'codTotal' | 'chargesTotal' | 'adjustmentsTotal';

/**
 * Admin view: amounts as stored plus the admin sign (+ = the client owes Emdad). D-171: `parts` has the totals of
 * each currency. The single fields are for a settlement in dollars alone; with lira on it they are null, so
 * nobody reads half of the money as if it were all.
 */
export function adminSettlementView<T extends Settlement>(s: T, lineCount: LineCount) {
  const { company: _c, lines: _l, events: _e, ...rest } = s as T & Record<string, unknown>;
  const dollarsAlone = lineCount.SYP_NEW === 0;
  const single = (amount: Prisma.Decimal) => (dollarsAlone ? amount.toFixed(2) : null);
  return {
    ...(rest as Omit<T, MoneyFields | 'company' | 'lines' | 'events'>),
    codTotal: single(s.codTotal),
    chargesTotal: single(s.chargesTotal),
    adjustmentsTotal: single(s.adjustmentsTotal),
    net: single(s.net),
    adminAmount: single(presentNet(s.net, 'admin')),
    whoOwes: dollarsAlone ? whoOwes(s.net) : null,
    parts: settlementPartViews(settlementParts(s, lineCount)),
  };
}

/** `dollarsAt`: the settlement's rate when this person may read the dollars behind a lira line, else null. */
export function adminLineView(l: SettlementLine, dollarsAt: Prisma.Decimal | null = null) {
  const { shippingFeeUsd: _s, fulfillmentFeeUsd: _f, subscriptionFeeUsd: _c, ...line } = l;
  return {
    ...line,
    ...(dollarsAt && isLira(l) ? { feesUsd: feesInDollarsView([l], dollarsAt) } : {}),
    codAmount: l.codAmount.toFixed(2),
    fulfillmentFee: l.fulfillmentFee.toFixed(2),
    shippingFee: l.shippingFee.toFixed(2),
    codFee: l.codFee.toFixed(2),
    subscriptionFee: l.subscriptionFee.toFixed(2),
    adjustment: l.adjustment.toFixed(2),
    carrierCost: l.carrierCost?.toFixed(2) ?? null,
    // D-183: in dollars; on a lira line only for a person who may read dollars.
    margin: lineProfitUsd(l, dollarsAt)?.marginUsd ?? null,
    net: l.net.toFixed(2),
    lineType: l.lineType as SettlementLineType,
  };
}

/** Database guarantees turned into clear answers. */
export function mapDbError(err: unknown): unknown {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    return new ConflictException('This item is already on another settlement. / هذا العنصر موجود في تسوية أخرى.');
  }
  const message = err instanceof Error ? err.message : '';
  const m = message.match(/(A (settled|cancelled) settlement cannot change\.|The lines of a \w+ settlement cannot change\.|This COD is settled and cannot change\.|A COD becomes settled only through its Settled settlement\.|The paid currency of a settlement cannot change\.|A settlement with a paid currency cannot be cancelled\.|The exchange rate of an issued settlement cannot change\.)/);
  if (m && !(err instanceof InvalidStateException)) return new InvalidStateException(m[1]);
  return err;
}
