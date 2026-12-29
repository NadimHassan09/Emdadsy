import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma, SettlementLine } from '@prisma/client';

import { ClientPrincipal } from '../../common/auth/client-principal.types';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { Public } from '../../common/auth/public.decorator';
import { RequiresSettlements, settlementsEnabled } from '../../common/finance/go-live-switch';
import { parseExportFormat, sendTabularExport } from '../../common/utils/tabular-export.util';
import { totalText } from '../../common/money/currency-totals';
import { outsideCode, type OrderCurrency } from '../../common/money/order-currency';
import { buildSettlementExport } from './settlement-export';
import { loadLineDetails } from './settlement-line-details';
import { countLines, lineCurrency, type LineCount } from './settlement-parts';
import { emptyCurrency, type PaperSettlement, partPayment, statementParts } from './settlement-statement';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { ClientUser } from '../client-portal/auth/client-user.decorator';
import { JwtClientAuthGuard } from '../client-portal/auth/jwt-client-auth.guard';
import { buildClientCopy } from './settlement-client-copy';
import { sendPdf, SettlementClientPdfService } from './settlement-client-pdf';
import { savedPdfLayout } from './settlement-pdf-layout';
import { presentNet, whoOwes } from './settlement-rules';
import { reportLang } from '../../pdf/report-document';

/** I-04: the client never sees a Draft; Cancelled stays visible only if it had been Issued. */
const CLIENT_VISIBLE: Prisma.SettlementWhereInput = {
  OR: [{ status: { in: ['issued', 'settled'] } }, { status: 'cancelled', issuedAt: { not: null } }],
};

function asPrincipal(client: ClientPrincipal): AuthPrincipal {
  return {
    id: client.id,
    companyId: client.companyId,
    role: client.role,
    tenantScope: 'restricted',
    authorizedCompanyIds: [client.companyId],
  };
}

type LiraTotals = Partial<Record<'codTotalSyp' | 'chargesTotalSyp' | 'adjustmentsTotalSyp' | 'netSyp', Prisma.Decimal>>;

/**
 * Allow-listed client view (no carrier cost, rule snapshot, staff ids or exchange rate). Client sign: + = Emdad owes you.
 * D-180: `parts` has the amounts of each currency, SYP first. The single amounts are for dollars alone; with lira they
 * are null, so nobody reads half of the money as if it were all.
 */
export function clientSettlementView(s: PaperSettlement & LiraTotals & {
  id: string;
  number: string;
  periodFrom: Date | null;
  periodTo: Date | null;
  issuedAt: Date | null;
  settledAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  codTotal: Prisma.Decimal;
  chargesTotal: Prisma.Decimal;
  adjustmentsTotal: Prisma.Decimal;
  net: Prisma.Decimal;
}, lineCount: LineCount = { USD: 1, SYP_NEW: 0 }) {
  const found = (['SYP_NEW', 'USD'] as const).filter((currency) => lineCount[currency] > 0);
  const parts = (found.length ? found : [emptyCurrency(s)]).map((currency) => partView(s, currency));
  const dollars = parts.length === 1 && parts[0].currency === 'USD' ? parts[0] : null;
  return {
    id: s.id,
    number: s.number,
    status: s.status,
    periodFrom: s.periodFrom,
    periodTo: s.periodTo,
    issuedAt: s.issuedAt,
    settledAt: s.settledAt,
    cancelledAt: s.cancelledAt,
    cancelReason: s.cancelReason,
    paymentReference: s.paymentReference,
    codTotal: dollars?.codTotal ?? null,
    chargesTotal: dollars?.chargesTotal ?? null,
    adjustmentsTotal: dollars?.adjustmentsTotal ?? null,
    net: dollars?.net ?? null,
    whoOwes: dollars?.whoOwes ?? null,
    parts,
  };
}

/** The totals and the payment of one currency. The shop reads the code SYP, never the one of the database. */
function partView(s: Parameters<typeof clientSettlementView>[0], currency: OrderCurrency) {
  const lira = currency === 'SYP_NEW';
  const text = (usd: Prisma.Decimal, syp: Prisma.Decimal | undefined) => totalText(lira ? syp ?? new Prisma.Decimal(0) : usd, currency);
  const net = lira ? s.netSyp ?? new Prisma.Decimal(0) : s.net;
  return {
    currency: outsideCode(currency),
    codTotal: text(s.codTotal, s.codTotalSyp),
    chargesTotal: text(s.chargesTotal, s.chargesTotalSyp),
    adjustmentsTotal: text(s.adjustmentsTotal, s.adjustmentsTotalSyp),
    net: totalText(presentNet(net, 'client'), currency),
    whoOwes: whoOwes(net),
    ...partPayment(s, currency),
  };
}

/** Settlement history entries the client never sees (carrier data is internal, I-03; so is the exchange rate, D-172). */
export const INTERNAL_EVENT_ACTIONS = new Set<string>(['carrier_cost_edited', 'rate_changed', 'special_rate_changed']);

export function clientLineView(l: SettlementLine) {
  const currency = lineCurrency(l);
  const money = (d: Prisma.Decimal) => totalText(d, currency);
  return {
    id: l.id,
    currency: outsideCode(currency),
    lineType: l.lineType,
    sourceType: l.sourceType,
    sourceId: l.sourceId,
    description: l.description,
    occurredAt: l.occurredAt,
    codAmount: money(l.codAmount),
    fulfillmentFee: money(l.fulfillmentFee),
    shippingFee: money(l.shippingFee),
    codFee: money(l.codFee),
    subscriptionFee: money(l.subscriptionFee),
    adjustment: money(l.adjustment),
    net: money(l.net),
    reason: l.reason,
    correctsLineId: l.correctsLineId,
    removedAt: l.removedAt,
    removeReason: l.removeReason,
  };
}

/** `GET /api/client/settlements`: the signed-in client's own Issued, Settled (and cancelled-after-issue) settlements. */
@Public()
@UseGuards(JwtClientAuthGuard)
@RequiresSettlements()
@Controller('client/settlements')
export class ClientSettlementsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientPdf: SettlementClientPdfService,
  ) {}

  @Get()
  async list(@ClientUser() client: ClientPrincipal) {
    return withTenantRls(this.prisma, asPrincipal(client), async (tx) => {
      const rows = await tx.settlement.findMany({
        where: { companyId: client.companyId, ...CLIENT_VISIBLE },
        orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
        take: 200,
      });
      const counted = await tx.settlementLine.groupBy({
        by: ['settlementId', 'currency'],
        where: { settlementId: { in: rows.map((s) => s.id) }, removedAt: null },
        _count: { _all: true },
      });
      const lineCounts = new Map<string, LineCount>(rows.map((s) => [s.id, { USD: 0, SYP_NEW: 0 }]));
      for (const c of counted) lineCounts.get(c.settlementId)![lineCurrency(c)] += c._count._all;
      return { items: rows.map((s) => clientSettlementView(s, lineCounts.get(s.id))) };
    });
  }

  /** FIN-0218: the client's export of its own Issued or Settled settlement (no carrier cost, no margin). */
  @Get(':id/export')
  async export(
    @ClientUser() client: ClientPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ) {
    const result = await withTenantRls(this.prisma, asPrincipal(client), async (tx) => {
      const s = await tx.settlement.findFirst({
        where: { id, companyId: client.companyId, ...CLIENT_VISIBLE },
        include: { lines: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
      });
      if (!s) throw new NotFoundException('Settlement not found.');
      return buildSettlementExport(
        parseExportFormat(format),
        { ...s, companyName: client.companyName },
        statementParts(s, s.lines, 'client', await loadLineDetails(tx, s.lines)),
      );
    });
    return sendTabularExport(res, result);
  }

  /** P-007: the client's own settlement as an A4 PDF, sorted and grouped as Emdad saved for this client. */
  @Get(':id/pdf')
  async pdf(
    @ClientUser() client: ClientPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('lang') lang: string | undefined,
    @Res() res: Response,
  ) {
    const { copy, layout } = await withTenantRls(this.prisma, asPrincipal(client), async (tx) => {
      const s = await tx.settlement.findFirst({
        where: { id, companyId: client.companyId, ...CLIENT_VISIBLE },
        include: { company: { select: { settlementPdfLayout: true } }, lines: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
      });
      if (!s) throw new NotFoundException('Settlement not found.');
      return {
        copy: buildClientCopy({ ...s, company: { id: s.companyId, name: client.companyName } }, await loadLineDetails(tx, s.lines)),
        layout: savedPdfLayout(s.company.settlementPdfLayout),
      };
    });
    sendPdf(res, await this.clientPdf.render(copy, reportLang(lang), layout));
  }

  @Get(':id')
  async get(@ClientUser() client: ClientPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return withTenantRls(this.prisma, asPrincipal(client), async (tx) => {
      const s = await tx.settlement.findFirst({
        where: { id, companyId: client.companyId, ...CLIENT_VISIBLE },
        include: {
          lines: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
          // FIN-0102: the client sees the history from issue on (draft work stays internal).
          events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        },
      });
      if (!s) throw new NotFoundException('Settlement not found.');
      const issuedAt = s.issuedAt ?? new Date(8.64e15);
      const view = clientSettlementView(s, countLines(s.lines));
      // FIN-0142: the same statement as the admin, client sign, no carrier cost or margin. Both lists have SYP first.
      const statements = statementParts(s, s.lines, 'client', await loadLineDetails(tx, s.lines));
      return {
        ...view,
        parts: view.parts.map((p, i) => ({ ...p, statement: statements[i].statement })),
        statement: view.net === null ? null : statements[0].statement,
        lines: s.lines.filter((l) => !l.removedAt || l.removedAt >= issuedAt).map(clientLineView),
        events: s.events
          .filter((e) => e.createdAt >= issuedAt || e.action === 'issued')
          // D-143 (I-03): a carrier-cost-only change is internal.
          .filter((e) => !INTERNAL_EVENT_ACTIONS.has(e.action))
          .map((e) => ({ action: e.action, reason: e.reason, lineId: e.lineId, createdAt: e.createdAt })),
      };
    });
  }
}

/** FIN-0212: tells the client portal whether to show Settlements (no guard: answers while off). */
@Public()
@UseGuards(JwtClientAuthGuard)
@Controller('client/finance-features')
export class ClientFinanceFeaturesController {
  @Get()
  features() {
    return { settlementsEnabled: settlementsEnabled() };
  }
}
