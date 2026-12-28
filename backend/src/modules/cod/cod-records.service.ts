import { legacyLedgerLive } from '../../common/finance/go-live-switch';
import { COD_AVAILABLE_DISABLE_REASON, disableCarrierUpdatesInTx } from '../shipping/carrier-updates-switch';
import { isSyrianPound } from '../../common/money/currency';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { compareCurrency, shownCode, totalText } from '../../common/money/currency-totals';
import { parseOrderCurrency, storedCurrency } from '../../common/money/order-currency';
import { assertWholeLiraAmount } from '../../common/money/request-currency';
import { readManagedUsdToSypRate, toAccountAmount, type AccountAmount } from '../financial/account-currency';
import { ConfigService } from '@nestjs/config';
import {
  CodGenerationStatus,
  CodRecordStatus,
  OmsOrderStatus,
  Prisma,
} from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { readCompanyIdCatalogFilter } from '../../common/auth/company-read-scope';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { FINANCE_AUDIT_ACTIONS, recordFinanceAudit } from '../../common/finance/finance-audit';
import { assertFinanceLevel } from '../../common/auth/finance-level.guard';
import { assertStaffCodTransition, isStaffCodStatus } from './cod-staff-status.rule';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { assertCodMayBeCorrected, assertCodMayLeaveAvailable } from '../settlements/settlement-cod';
import { resolveBranding } from '../../pdf/branding';
import { PdfService } from '../../pdf/pdf.service';
import { REPORT_PDF_OPTIONS, reportFooterTemplate, type ReportBrand, type ReportLang } from '../../pdf/report-document';
import { COD_ADJUSTMENT_REASON_MESSAGE, CreateCodAdjustmentDto, SetCodAmountDto, ZeroCodAfterDeliveryDto } from './dto/cod.dto';
import {
  brokenUnitsDeduction,
  canEditCodAmount,
  codRecordAmountBlock,
  COD_EDIT_CLOSED_ORDER_STATUSES,
  COD_EDIT_FORBIDDEN_MESSAGE,
  COD_SET_REASON_MESSAGE,
  resolveNewCodAmount,
} from './cod-set-amount.rule';
import { canZeroCodAfterDelivery, codZeroAfterDeliveryBlock, COD_ZERO_REASON_MESSAGE } from './cod-zero-after-delivery.rule';
import {
  CodLockedError,
  applyReturnAdjustmentInTx,
  deliveryRevertCodBlock,
  invalidateCodInTx,
  legacyOrderCodStatus,
  markCodReturnedInTx,
  reactivateCodInTx,
  recordCodGenerationFailure,
} from './cod-lifecycle';
import { ListCodRecordsQueryDto } from './dto/list-cod-records-query.dto';
import { RealtimeService } from '../realtime/realtime.service';
import { buildTabularExport } from '../../common/utils/tabular-export.util';
import {
  buildCodRecordWhere,
  buildCodStatusCountWhere,
  toCodStatusCounts,
  withCodPageVisibility,
  type CodListFilterInput,
} from './cod-list-filter.util';
import { buildCodReportHtml } from './cod-export-pdf.util';
import type { CodReportLayout } from './cod-report-layout';
import {
  buildCodReportWorkbook,
  codExportFilename,
  codReportClientLabel,
  type CodExportRecord,
} from './cod-export.util';

const EXPORT_PAGE_SIZE = 500;

const INCLUDE = {
  company: { select: { id: true, name: true } },
  omsOrder: {
    select: {
      id: true,
      orderNumber: true,
      status: true,
      recipientName: true,
      city: true,
      paymentMethod: true,
      trackingNumber: true,
      outboundOrderId: true,
      outboundOrder: {
        select: {
          id: true,
          orderNumber: true,
          trackingNumber: true,
        },
      },
    },
  },
  adjustments: { orderBy: { createdAt: 'asc' as const } },
  // FIN-0128: the settlement that settled this COD (link from the COD page).
  settlement: { select: { id: true, number: true } },
} satisfies Prisma.CodRecordInclude;

function serialize(record: {
  id: string;
  companyId: string;
  omsOrderId: string;
  originalAmount: Prisma.Decimal;
  currency: string;
  status: CodRecordStatus;
  notes: string | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  availableAt: Date | null;
  paidOutAt: Date | null;
  invalidatedAt?: Date | null;
  invalidationReason?: string | null;
  settledAt?: Date | null;
  settlement?: { id: string; number: string } | null;
  company?: { id: string; name: string } | null;
  omsOrder?: {
    id: string;
    orderNumber: string;
    status: string;
    recipientName: string | null;
    paymentMethod: string | null;
    trackingNumber?: string | null;
    outboundOrderId?: string | null;
    outboundOrder?: {
      id: string;
      orderNumber: string;
      trackingNumber: string | null;
    } | null;
  } | null;
  adjustments: Array<{
    id: string;
    amount: Prisma.Decimal;
    reason: string | null;
    omsReturnId: string | null;
    reversesAdjustmentId?: string | null;
    createdAt: Date;
    createdBy: string;
  }>;
}) {
  const adjustmentSum = record.adjustments.reduce(
    (s, a) => s.add(a.amount),
    new Prisma.Decimal(0),
  );
  const currentAmount = record.originalAmount.add(adjustmentSum);
  return {
    id: record.id,
    companyId: record.companyId,
    company: record.company ?? null,
    omsOrderId: record.omsOrderId,
    omsOrder: record.omsOrder ?? null,
    originalAmount: record.originalAmount.toString(),
    currentAmount: currentAmount.toString(),
    currency: record.currency,
    status: record.status,
    notes: record.notes,
    createdBy: record.createdBy,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    availableAt: record.availableAt,
    paidOutAt: record.paidOutAt,
    invalidatedAt: record.invalidatedAt ?? null,
    invalidationReason: record.invalidationReason ?? null,
    settledAt: record.settledAt ?? null,
    settlement: record.settlement ?? null,
    adjustments: record.adjustments.map((a) => ({
      id: a.id,
      amount: a.amount.toString(),
      reason: a.reason,
      omsReturnId: a.omsReturnId,
      reversesAdjustmentId: a.reversesAdjustmentId ?? null,
      createdAt: a.createdAt,
      createdBy: a.createdBy,
    })),
  };
}

@Injectable()
export class CodRecordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
    private readonly realtime: RealtimeService,
    private readonly pdf: PdfService,
    private readonly config: ConfigService,
  ) {}

  private async recordEvent(
    tx: Prisma.TransactionClient,
    params: {
      omsOrderId: string;
      companyId: string;
      eventType: string;
      createdBy: string;
      payload?: Record<string, unknown>;
    },
  ) {
    await tx.omsOrderEvent.create({
      data: {
        omsOrderId: params.omsOrderId,
        companyId: params.companyId,
        eventType: params.eventType,
        createdBy: params.createdBy,
        payload: params.payload as never,
      },
    });
  }

  /** D-140: the COD page lists only COD of orders that are Delivered now (list, counts and export). */
  private resolveListWhere(user: AuthPrincipal, query: ListCodRecordsQueryDto) {
    return withCodPageVisibility(buildCodRecordWhere(this.resolveListFilter(user, query)));
  }

  private resolveListFilter(user: AuthPrincipal, query: ListCodRecordsQueryDto): CodListFilterInput {
    const amountCurrency = query.amountCurrency ? parseOrderCurrency(query.amountCurrency) : undefined;
    if (amountCurrency === null) throw new BadRequestException('The currency of the amount must be USD or SYP. / عملة المبلغ يجب أن تكون USD أو SYP.');
    const companyId = readCompanyIdCatalogFilter(
      this.companyAccess,
      user,
      query.companyId,
    );
    return {
      companyId,
      status: query.status,
      omsOrderId: query.omsOrderId,
      search: query.search,
      createdFrom: query.createdFrom,
      createdTo: query.createdTo,
      amountMin: query.amountMin,
      amountMax: query.amountMax,
      amountCurrency,
    };
  }

  async list(user: AuthPrincipal, query: ListCodRecordsQueryDto) {
    const where = this.resolveListWhere(user, query);

    return withTenantRls(this.prisma, user, async (tx) => {
      const [items, total] = await Promise.all([
        tx.codRecord.findMany({
          where,
          include: INCLUDE,
          orderBy: { createdAt: 'desc' },
          take: query.limit,
          skip: query.offset,
        }),
        tx.codRecord.count({ where }),
      ]);
      return {
        items: items.map(serialize),
        total,
        limit: query.limit,
        offset: query.offset,
      };
    });
  }

  /** FIN-0210: count per status for the current filters (the status filter itself is ignored). */
  async statusCounts(user: AuthPrincipal, query: ListCodRecordsQueryDto) {
    const where = withCodPageVisibility(buildCodStatusCountWhere(this.resolveListFilter(user, query)));
    return withTenantRls(this.prisma, user, async (tx) => {
      const rows = await tx.codRecord.groupBy({ by: ['status', 'currency'], where, _count: { _all: true }, _sum: { originalAmount: true } });
      // FIN-0128 (D-103): current amount per status (original + adjustments); the total leaves Invalid COD out.
      const adj = await Promise.all(
        rows.map((r) =>
          tx.codAdjustment.aggregate({
            where: { codRecord: { AND: [where, { status: r.status, currency: r.currency }] } },
            _sum: { amount: true },
          }),
        ),
      );
      // D-165: `amounts` keeps its shape and holds dollars only; `byCurrency` has every currency on its own.
      const amounts: Partial<Record<CodRecordStatus, string>> = {};
      let valid = new Prisma.Decimal(0);
      const byCurrency = rows.map((r, i) => {
        const amount = new Prisma.Decimal(r._sum.originalAmount ?? 0).plus(adj[i]._sum.amount ?? 0);
        if (r.currency === 'USD') {
          amounts[r.status] = amount.toFixed(2);
          if (r.status !== 'invalidated') valid = valid.plus(amount);
        }
        return { status: r.status, currency: r.currency, count: r._count._all, amount: totalText(amount, r.currency) };
      });
      byCurrency.sort((a, b) => compareCurrency(a.currency, b.currency) || a.status.localeCompare(b.status));
      return { ...toCodStatusCounts(rows), byCurrency, amounts: { ...amounts, allValid: valid.toFixed(2) } as Partial<Record<CodRecordStatus, string>> & { allValid: string } };
    });
  }

  private async loadExportDataset(
    user: AuthPrincipal,
    query: ListCodRecordsQueryDto & { ids?: string[] },
  ): Promise<{ records: CodExportRecord[]; clientLabel: string }> {
    // Owner 2026-12-07: ticked rows narrow the export; the filters and company access still apply.
    const listWhere = this.resolveListWhere(user, query);
    const where = codExportWhere(listWhere, query.ids);
    const records = await withTenantRls(this.prisma, user, async (tx) => {
      const rows: CodExportRecord[] = [];
      let offset = 0;
      for (;;) {
        const page = await tx.codRecord.findMany({
          where,
          include: INCLUDE,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: EXPORT_PAGE_SIZE,
          skip: offset,
        });
        for (const record of page) {
          const serialized = serialize(record);
          rows.push({
            id: serialized.id,
            companyName: serialized.company?.name ?? null,
            omsOrderId: serialized.omsOrderId,
            orderNumber: serialized.omsOrder?.orderNumber ?? null,
            outboundOrderNumber: serialized.omsOrder?.outboundOrder?.orderNumber ?? null,
            recipientName: serialized.omsOrder?.recipientName ?? null,
            city: record.omsOrder?.city ?? null,
            trackingNumber:
              serialized.omsOrder?.trackingNumber?.trim() ||
              serialized.omsOrder?.outboundOrder?.trackingNumber?.trim() ||
              null,
            currentAmount: serialized.currentAmount,
            currency: serialized.currency,
            status: serialized.status,
            availableAt: serialized.availableAt,
            paidOutAt: serialized.paidOutAt,
            createdAt: record.createdAt,
          });
        }
        if (page.length < EXPORT_PAGE_SIZE) break;
        offset += page.length;
      }
      return rows;
    });

    // P-007: read from the page's filter, not from `where`: ticked rows wrap it, and the client's name was lost.
    let filteredClient: string | null = null;
    const scopedCompanyId = listWhere.companyId;
    if (typeof scopedCompanyId === 'string' && scopedCompanyId) {
      const company = await this.prisma.company.findUnique({
        where: { id: scopedCompanyId },
        select: { name: true },
      });
      filteredClient = company?.name?.trim() || scopedCompanyId;
    }

    return { records, clientLabel: codReportClientLabel(filteredClient, records) };
  }

  async exportXlsx(
    user: AuthPrincipal,
    query: ListCodRecordsQueryDto & { ids?: string[] },
  ): Promise<{ buffer: Buffer; filename: string }> {
    const { records, clientLabel } = await this.loadExportDataset(user, query);
    const buffer = await buildCodReportWorkbook({
      records,
      exportedAt: new Date(),
      clientLabel,
    });
    return { buffer, filename: codExportFilename(clientLabel, 'xlsx') };
  }

  /** CSV with the same dataset as the Excel report (UTF-8 BOM, formula-sanitised cells). */
  async exportCsv(
    user: AuthPrincipal,
    query: ListCodRecordsQueryDto & { ids?: string[] },
  ): Promise<{ body: string; filename: string }> {
    const { records, clientLabel } = await this.loadExportDataset(user, query);
    const result = await buildTabularExport({
      format: 'csv',
      baseName: 'cod-records',
      sheetName: 'COD',
      title: 'COD Export',
      columns: [
        { header: 'Order #', key: 'orderNumber' },
        { header: 'Outbound #', key: 'outboundOrderNumber' },
        { header: 'Client', key: 'companyName' },
        { header: 'Recipient', key: 'recipientName' },
        { header: 'Tracking', key: 'trackingNumber' },
        { header: 'Amount', key: 'currentAmount' },
        { header: 'Currency', key: 'currency' },
        { header: 'Status', key: 'status' },
        { header: 'Available at', key: 'availableAt' },
        { header: 'Paid out at', key: 'paidOutAt' },
      ],
      rows: records.map((r) => ({
        ...r,
        currency: shownCode(r.currency),
        availableAt: r.availableAt ? new Date(r.availableAt) : null,
        paidOutAt: r.paidOutAt ? new Date(r.paidOutAt) : null,
      })),
    });
    return {
      body: String(result.body),
      filename: codExportFilename(clientLabel, 'xlsx').replace(/\.xlsx$/, '.csv'),
    };
  }

  async exportPdf(
    user: AuthPrincipal,
    query: ListCodRecordsQueryDto & { ids?: string[]; lang?: ReportLang } & Partial<CodReportLayout>,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const { records, clientLabel } = await this.loadExportDataset(user, query);
    // The report was in English only; it stays so for a caller that does not say.
    const lang = query.lang ?? 'en';
    const { companyName, companyNameAr } = resolveBranding(this.config);
    const brand: ReportBrand = { companyName, companyNameAr, logoDataUri: this.pdf.logo, fontFaceCss: this.pdf.fontFaceCss };
    const buffer = await this.pdf.renderHtml(buildCodReportHtml({ records, clientLabel, brand, lang, layout: query }), {
      ...REPORT_PDF_OPTIONS,
      footerTemplate: reportFooterTemplate({ lang, brand, reference: '' }),
    });
    return { buffer, filename: codExportFilename(clientLabel, 'pdf') };
  }

  async findById(id: string, user: AuthPrincipal) {
    const record = await withTenantRls(this.prisma, user, async (tx) =>
      tx.codRecord.findUnique({ where: { id }, include: INCLUDE }),
    );
    if (!record) throw new NotFoundException('COD record not found.');
    this.companyAccess.validateResourceOwnership(user, record);
    return serialize(record);
  }

  async findByOmsOrder(omsOrderId: string, user: AuthPrincipal) {
    const record = await withTenantRls(this.prisma, user, async (tx) =>
      tx.codRecord.findUnique({
        where: { omsOrderId },
        include: INCLUDE,
      }),
    );
    if (!record) return null;
    this.companyAccess.validateResourceOwnership(user, record);
    return serialize(record);
  }

  /**
   * Idempotent COD creation on Delivered. Unique on omsOrderId.
   * Non-COD orders: marks generation none and returns null.
   */
  async generateForDeliveredOrder(user: AuthPrincipal, omsOrderId: string) {
    const order = await this.prisma.omsOrder.findUnique({
      where: { id: omsOrderId },
    });
    if (!order) throw new NotFoundException('OMS order not found.');
    this.companyAccess.validateResourceOwnership(user, order);

    if (order.status !== OmsOrderStatus.delivered) {
      throw new InvalidStateException('COD is only generated for Delivered orders.');
    }

    if (order.paymentMethod !== 'COD') {
      await this.prisma.omsOrder.update({
        where: { id: omsOrderId },
        data: { codGenerationStatus: CodGenerationStatus.none },
      });
      return null;
    }

    const existing = await this.prisma.codRecord.findUnique({
      where: { omsOrderId },
      include: INCLUDE,
    });
    if (existing) {
      // FIN-0044: delivered again after a revert: the same record comes back as Pending.
      if (existing.status === CodRecordStatus.invalidated) {
        await withTenantRls(this.prisma, user, (tx) =>
          reactivateCodInTx(tx, { omsOrderId, actor: user, reason: 'Delivered again' }),
        );
        const again = await this.prisma.codRecord.findUniqueOrThrow({ where: { omsOrderId }, include: INCLUDE });
        this.realtime.emitCodUpdated(order.companyId, { orderId: omsOrderId, codRecordId: again.id, status: again.status });
        return serialize(again);
      }
      await this.prisma.omsOrder.update({
        where: { id: omsOrderId },
        data: { codGenerationStatus: CodGenerationStatus.ok, codGenerationError: null },
      });
      return serialize(existing);
    }

    // FIN-0042: every reason COD cannot be created is stored on the order and staff are notified.
    const fail = async (message: string): Promise<never> => {
      await recordCodGenerationFailure(this.prisma, order, message);
      throw new BadRequestException(message);
    };

    // Prefer stored COD (merchandise). Do not fall back to order.subtotal (includes shipping fee / billing).
    const amount = order.codAmount ?? new Prisma.Decimal(0);
    // D-146: a COD that staff set to 0 by hand (broken product) still gets its record, at 0, so the
    // order settles like any delivered order. A 0 from missing prices is still refused (D-027).
    const staffZero = amount.isZero() && order.codAmountManual === true;
    if (amount.lte(0) && !staffZero) {
      return fail('The COD amount is 0, so no COD record was created. Correct the item prices first.');
    }

    // The finance account is USD only: convert the COD to USD before it counts as pending.
    // D-165: a lira COD has no dollar value and never waits for a rate; only the retired ledger used that value.
    const lira = storedCurrency(order.currency) === 'SYP_NEW';
    const accountAmount: Pick<AccountAmount, 'fxRate' | 'fxSource'> & { amount: Prisma.Decimal | null } | null = lira
      ? { amount: null, fxRate: null, fxSource: null }
      : toAccountAmount(amount, order.currency, await readManagedUsdToSypRate(this.prisma));
    if (!accountAmount) {
      return fail(
        'No USD/SYP exchange rate is available, so this SYP COD cannot be added to the client account. Set the rate on Carriers first.',
      );
    }

    try {
      const created = await withTenantRls(this.prisma, user, async (tx) => {
        const row = await tx.codRecord.create({
          data: {
            companyId: order.companyId,
            omsOrderId: order.id,
            originalAmount: amount,
            currency: order.currency ?? 'USD',
            status: CodRecordStatus.pending,
            createdBy: user.id,
            accountAmount: accountAmount.amount,
            accountFxRate: accountAmount.fxRate,
            accountFxSource: accountAmount.fxSource,
          },
          include: INCLUDE,
        });
        if (legacyLedgerLive() && accountAmount.amount) {
          await tx.clientFinancialAccount.upsert({
            where: { companyId: order.companyId },
            create: {
              companyId: order.companyId,
              pendingBalance: accountAmount.amount,
              currency: 'USD',
            },
            update: {
              pendingBalance: { increment: accountAmount.amount },
            },
          });
        }
        await tx.omsOrder.update({
          where: { id: omsOrderId },
          data: {
            codGenerationStatus: CodGenerationStatus.ok,
            codGenerationError: null,
            codStatus: legacyOrderCodStatus(CodRecordStatus.pending),
          },
        });
        await this.recordEvent(tx, {
          omsOrderId,
          companyId: order.companyId,
          eventType: 'cod.generated',
          createdBy: user.id,
          payload: { codRecordId: row.id, originalAmount: amount.toString() },
        });
        return row;
      });
      return serialize(created);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const again = await this.prisma.codRecord.findUnique({
          where: { omsOrderId },
          include: INCLUDE,
        });
        if (again) {
          await this.prisma.omsOrder.update({
            where: { id: omsOrderId },
            data: { codGenerationStatus: CodGenerationStatus.ok },
          });
          return serialize(again);
        }
      }
      await recordCodGenerationFailure(
        this.prisma,
        order,
        `COD could not be created: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw err;
    }
  }

  async retryGeneration(omsOrderId: string, user: AuthPrincipal) {
    assertFinanceLevel(user, 'write');
    return this.generateForDeliveredOrder(user, omsOrderId);
  }

  /**
   * FIN-0044 (D-002): a delivery revert invalidates the COD record (reason, who, when). It is never
   * deleted; it leaves every total, and a later delivery brings the same record back as Pending.
   */
  async voidForDeliveryRevert(user: AuthPrincipal, omsOrderId: string, reason: string) {
    assertFinanceLevel(user, 'write'); // D-126 (D-007)
    const order = await this.prisma.omsOrder.findUnique({ where: { id: omsOrderId } });
    if (!order) throw new NotFoundException('OMS order not found.');
    this.companyAccess.validateResourceOwnership(user, order);

    const result = await withTenantRls(this.prisma, user, (tx) =>
      this.voidForDeliveryRevertInTx(tx, user, omsOrderId, reason),
    );
    if (!result) return null;
    this.emitDeliveryRevertVoid(order.companyId, omsOrderId, result.codRecordId);
    return { invalidated: true as const, codRecordId: result.codRecordId };
  }

  /**
   * FIN-0044 inside the caller's transaction, so "Revert delivery" changes the order and its COD
   * together or not at all. M1-02: refused while the COD is Available ("Move the COD back to Pending
   * first", same pattern as D-011); a paid out or settled COD stays locked (D-010).
   */
  async voidForDeliveryRevertInTx(
    tx: Prisma.TransactionClient,
    user: AuthPrincipal,
    omsOrderId: string,
    reason: string,
  ): Promise<{ codRecordId: string } | null> {
    const rec = await tx.codRecord.findUnique({ where: { omsOrderId }, select: { status: true } });
    const blocked = deliveryRevertCodBlock(rec?.status);
    if (blocked) throw new InvalidStateException(blocked);

    let done: { codRecordId: string } | null;
    try {
      done = await invalidateCodInTx(tx, { omsOrderId, actor: user, reason });
    } catch (err) {
      if (err instanceof CodLockedError) throw new InvalidStateException(err.message);
      throw err;
    }
    if (!done) {
      await tx.omsOrder.update({
        where: { id: omsOrderId },
        data: { codGenerationStatus: CodGenerationStatus.none, codGenerationError: null, codStatus: null },
      });
    }
    return done;
  }

  /** Tells open portals that a delivery revert invalidated this COD (call after the commit). */
  emitDeliveryRevertVoid(companyId: string, omsOrderId: string, codRecordId: string) {
    this.realtime.emitCodUpdated(companyId, {
      orderId: omsOrderId,
      codRecordId,
      status: CodRecordStatus.invalidated,
    });
  }

  /**
   * M2-09: the waybill QR / tracking / order number → the order and its COD record. Read-only.
   * Limited to the admin's own company, so a reference another company also uses finds theirs, and
   * another company's order is simply "not found" (nothing about it is revealed).
   */
  private async findCodByScanCode(user: AuthPrincipal, rawCode: string) {
    const trimmed = (rawCode || '').trim();
    if (!trimmed) {
      throw new BadRequestException('Please scan or enter a valid code.');
    }

    let cleanCode = trimmed;
    try {
      if (cleanCode.startsWith('http://') || cleanCode.startsWith('https://')) {
        const url = new URL(cleanCode);
        const segments = url.pathname.split('/').filter(Boolean);
        if (segments.length > 0) {
          cleanCode = decodeURIComponent(segments[segments.length - 1]);
        }
      }
    } catch {
      // keep the raw code
    }

    const strippedEmd = cleanCode.replace(/^emd-/i, '');
    const candidates = Array.from(
      new Set([cleanCode, trimmed, strippedEmd].filter(Boolean)),
    );

    const uuidRe =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const tenantId = this.companyAccess.requireReadTenantScope(user);
    const inTenant = tenantId ? { companyId: tenantId } : {};
    const orderSelect = {
      id: true,
      companyId: true,
      orderNumber: true,
      company: { select: { name: true } },
    } as const;

    let matchedOrder: {
      id: string;
      companyId: string;
      orderNumber: string;
      company?: { name: string } | null;
    } | null = null;

    for (const candidate of candidates) {
      const isUuid = uuidRe.test(candidate);
      const order = await this.prisma.omsOrder.findFirst({
        where: {
          ...inTenant,
          OR: [
            ...(isUuid ? [{ id: candidate }] : []),
            { orderNumber: { equals: candidate, mode: 'insensitive' } },
            { clientReference: { equals: candidate, mode: 'insensitive' } },
            { trackingNumber: { equals: candidate, mode: 'insensitive' } },
          ],
        },
        select: orderSelect,
      });
      if (order) {
        matchedOrder = order;
        break;
      }
    }

    if (!matchedOrder) {
      for (const candidate of candidates) {
        const outbound = await this.prisma.outboundOrder.findFirst({
          where: {
            ...inTenant,
            omsOrder: { isNot: null },
            OR: [
              { trackingNumber: { equals: candidate, mode: 'insensitive' } },
              { orderNumber: { equals: candidate, mode: 'insensitive' } },
            ],
          },
          select: { omsOrder: { select: orderSelect } },
        });
        if (outbound?.omsOrder) {
          matchedOrder = outbound.omsOrder;
          break;
        }

        const carrierShipment = await this.prisma.carrierShipment.findFirst({
          where: {
            ...(tenantId ? { outboundOrder: { companyId: tenantId } } : {}),
            OR: [
              { trackingNumber: { equals: candidate, mode: 'insensitive' } },
              { externalAwb: { equals: candidate, mode: 'insensitive' } },
            ],
          },
          select: {
            outboundOrder: { select: { omsOrder: { select: orderSelect } } },
          },
        });
        if (carrierShipment?.outboundOrder?.omsOrder) {
          matchedOrder = carrierShipment.outboundOrder.omsOrder;
          break;
        }
      }
    }

    if (!matchedOrder) {
      throw new NotFoundException(
        `No order found for code (${cleanCode}). Scan the correct waybill QR.`,
      );
    }

    this.companyAccess.validateResourceOwnership(user, matchedOrder);

    const record = await this.prisma.codRecord.findUnique({
      where: { omsOrderId: matchedOrder.id },
      select: { id: true, status: true, companyId: true },
    });
    if (!record) {
      throw new NotFoundException(
        `Order ${matchedOrder.orderNumber} has no COD record.`,
      );
    }
    this.companyAccess.validateResourceOwnership(user, record);

    return { order: matchedOrder, record };
  }

  /**
   * M2-09 "scan first, confirm once": what a scanned code points at, without changing anything.
   * The page lists these, the employee checks the list, and only then are the statuses applied.
   */
  async lookupByScan(
    user: AuthPrincipal,
    rawCode: string,
  ): Promise<{
    codRecordId: string;
    omsOrderId: string;
    orderNumber: string;
    clientName: string;
    status: CodRecordStatus;
  }> {
    const { order, record } = await this.findCodByScanCode(user, rawCode);
    return {
      codRecordId: record.id,
      omsOrderId: order.id,
      orderNumber: order.orderNumber,
      clientName: order.company?.name ?? '—',
      status: record.status,
    };
  }

  /**
   * Resolve a waybill QR / tracking / order number to a COD record and set its status.
   * When the record is already in the target status, returns without writing.
   * M2-09: "Paid out" is never set by scan (money handed over is confirmed on the record).
   */
  async setStatusByScan(
    user: AuthPrincipal,
    rawCode: string,
    status: CodRecordStatus,
  ): Promise<{
    ok: boolean;
    action: 'updated' | 'unchanged';
    codRecordId: string;
    orderNumber: string;
    clientName: string;
    previousStatus: CodRecordStatus;
    status: CodRecordStatus;
    message: string;
  }> {
    // FIN-0002 / FIN-0043: checked before the lookup, so a refused request reads nothing.
    assertFinanceLevel(user, 'cod-status');
    if (!isStaffCodStatus(status)) assertStaffCodTransition('pending', status);

    const { order, record } = await this.findCodByScanCode(user, rawCode);
    const orderNumber = order.orderNumber;
    const clientName = order.company?.name ?? '—';

    if (record.status === status) {
      return {
        ok: true,
        action: 'unchanged',
        codRecordId: record.id,
        orderNumber,
        clientName,
        previousStatus: record.status,
        status,
        message: `${orderNumber} is already ${status}; no change.`,
      };
    }

    await this.setStatus(record.id, user, status);
    return {
      ok: true,
      action: 'updated',
      codRecordId: record.id,
      orderNumber,
      clientName,
      previousStatus: record.status,
      status,
      message: `${orderNumber} COD status set to ${status}.`,
    };
  }

  async setStatus(id: string, user: AuthPrincipal, status: CodRecordStatus) {
    const existing = await this.prisma.codRecord.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('COD record not found.');
    this.companyAccess.validateResourceOwnership(user, existing);
    assertFinanceLevel(user, 'cod-status');
    assertStaffCodTransition(existing.status, status);

    if (existing.status === status) {
      const full = await this.prisma.codRecord.findUnique({
        where: { id },
        include: INCLUDE,
      });
      return serialize(full!);
    }

    // Only pending <-> available reaches this point (FIN-0043).
    const now = new Date();
    const availableAt = status === 'available' ? existing.availableAt ?? now : null;
    const paidOutAt = null;
    const legacyCodStatus = legacyOrderCodStatus(status);

    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      // FIN-0106 (D-011): not while the COD is on a Draft or Issued settlement.
      if (existing.status === CodRecordStatus.available && status !== CodRecordStatus.available) {
        await assertCodMayLeaveAvailable(tx, id);
      }
      const row = await tx.codRecord.update({
        where: { id },
        data: {
          status,
          availableAt,
          paidOutAt,
        },
        include: INCLUDE,
      });
      await this.recordEvent(tx, {
        omsOrderId: row.omsOrderId,
        companyId: row.companyId,
        eventType: 'cod.status_changed',
        createdBy: user.id,
        payload: { from: existing.status, to: status, codRecordId: id },
      });
      // FIN-0006: saved with the change or not at all.
      await recordFinanceAudit(tx, user, {
        action: FINANCE_AUDIT_ACTIONS.COD_STATUS_CHANGED,
        resourceType: 'cod_record',
        resourceId: id,
        companyId: row.companyId,
        before: { status: existing.status, availableAt: existing.availableAt },
        after: { status, availableAt },
      });
      await tx.omsOrder.update({
        where: { id: row.omsOrderId },
        data: {
          codStatus: legacyCodStatus,
          ...(status === 'available'
            ? { codCollectedAt: existing.availableAt ?? now }
            : { codCollectedAt: null, codRemittedAt: null }),
        },
      });
      // D-023 (Milestone 6): an Available COD stops carrier updates for its order.
      if (status === 'available') {
        await disableCarrierUpdatesInTx(tx, {
          omsOrderId: row.omsOrderId,
          actorId: null,
          reason: COD_AVAILABLE_DISABLE_REASON,
          automatic: true,
        });
      }
      return row;
    });

    this.realtime.emitCodUpdated(updated.companyId, {
      orderId: updated.omsOrderId,
      codRecordId: updated.id,
      status,
    });
    return serialize(updated);
  }

  async addManualAdjustment(
    id: string,
    user: AuthPrincipal,
    dto: CreateCodAdjustmentDto,
  ) {
    assertFinanceLevel(user, 'write');
    const existing = await this.prisma.codRecord.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('COD record not found.');
    this.companyAccess.validateResourceOwnership(user, existing);
    if (existing.status === CodRecordStatus.paid_out) {
      throw new InvalidStateException('Cannot adjust a paid-out COD record.');
    }
    if (existing.status === CodRecordStatus.settled) {
      throw new InvalidStateException('Cannot adjust a settled COD record.');
    }
    if (existing.status === CodRecordStatus.returned) {
      throw new InvalidStateException('Cannot adjust a returned COD record.');
    }
    if (existing.status === CodRecordStatus.invalidated) {
      throw new InvalidStateException('Cannot adjust an invalidated COD record (its delivery was reverted).');
    }

    // FIN-0049: never a default reason.
    const reason = dto.reason?.trim() ?? '';
    if (reason.length < 3) throw new BadRequestException(COD_ADJUSTMENT_REASON_MESSAGE);
    assertWholeLiraAmount(storedCurrency(existing.currency), 'amount', dto.amount);
    // D-027: a COD is never 0 or below, so a correction must leave it above 0.
    const sums = await this.prisma.codAdjustment.aggregate({ where: { codRecordId: id }, _sum: { amount: true } });
    const nextAmount = existing.originalAmount.plus(sums._sum.amount ?? 0).plus(dto.amount);
    if (new Prisma.Decimal(dto.amount).isZero()) {
      throw new BadRequestException('The correction does not change the COD amount.');
    }
    if (nextAmount.lte(0)) {
      throw new BadRequestException('The COD amount must stay above 0. For a full return, complete the return instead.');
    }
    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      // Q-04: not while the COD is on an Issued settlement (use a settlement line instead).
      await assertCodMayBeCorrected(tx, id);
      const before = await tx.codRecord.findUnique({ where: { id }, include: INCLUDE });
      await tx.codAdjustment.create({
        data: {
          codRecordId: id,
          amount: new Prisma.Decimal(dto.amount),
          reason,
          createdBy: user.id,
        },
      });
      await this.recordEvent(tx, {
        omsOrderId: existing.omsOrderId,
        companyId: existing.companyId,
        eventType: 'cod.adjustment_created',
        createdBy: user.id,
        payload: { amount: dto.amount, reason: dto.reason, manual: true },
      });
      const after = await tx.codRecord.findUnique({ where: { id }, include: INCLUDE });
      // FIN-0006: saved with the change or not at all.
      await recordFinanceAudit(tx, user, {
        action: FINANCE_AUDIT_ACTIONS.COD_ADJUSTED,
        resourceType: 'cod_record',
        resourceId: id,
        companyId: existing.companyId,
        reason,
        before: { currentAmount: serialize(before!).currentAmount },
        after: { currentAmount: serialize(after!).currentAmount, adjustment: String(dto.amount) },
      });
      return after;
    });

    return serialize(updated!);
  }

  /**
   * D-142 (owner 2026-12-17): the product of a delivered order turned out broken. The order stays
   * Delivered and no stock moves; its COD becomes 0 (the buyer is paid back, the client still pays the
   * shipping fee). One transaction: a correction of minus the current amount (COD record to 0), the
   * order's COD to 0, an order event and the finance audit row. Owner, admins, warehouse staff, finance.
   */
  async zeroAfterDelivery(id: string, user: AuthPrincipal, dto: ZeroCodAfterDeliveryDto) {
    if (!canZeroCodAfterDelivery(user.role)) {
      throw new ForbiddenException('Only the owner, admins and warehouse staff can set the COD to 0.');
    }
    const reason = dto.reason?.trim() ?? '';
    if (reason.length < 3) throw new BadRequestException(COD_ZERO_REASON_MESSAGE);
    const existing = await this.prisma.codRecord.findUnique({
      where: { id },
      include: { omsOrder: { select: { id: true, status: true, paymentMethod: true, codAmount: true } } },
    });
    if (!existing) throw new NotFoundException('COD record not found.');
    this.companyAccess.validateResourceOwnership(user, existing);

    const updated = await withTenantRls(this.prisma, user, async (tx) => {
      // Read again inside the transaction so two clicks cannot both subtract the amount.
      const before = await tx.codRecord.findUnique({ where: { id }, include: INCLUDE });
      const order = await tx.omsOrder.findUnique({
        where: { id: existing.omsOrderId },
        select: { id: true, status: true, paymentMethod: true, codAmount: true },
      });
      const sums = await tx.codAdjustment.aggregate({ where: { codRecordId: id }, _sum: { amount: true } });
      const current = existing.originalAmount.plus(sums._sum.amount ?? 0);
      const block = codZeroAfterDeliveryBlock({
        orderStatus: order?.status ?? '',
        paymentMethod: order?.paymentMethod ?? null,
        codStatus: before?.status ?? null,
        currentAmount: current,
      });
      if (block) throw new InvalidStateException(block);
      // Q-04: not while the COD is on an Issued settlement.
      await assertCodMayBeCorrected(tx, id);
      await tx.codAdjustment.create({
        data: { codRecordId: id, amount: current.neg(), reason, createdBy: user.id },
      });
      await tx.omsOrder.update({
        where: { id: existing.omsOrderId },
        data: { codAmount: new Prisma.Decimal(0), codAmountManual: true },
      });
      await this.recordEvent(tx, {
        omsOrderId: existing.omsOrderId,
        companyId: existing.companyId,
        eventType: 'cod.zeroed_after_delivery',
        createdBy: user.id,
        payload: { previousAmount: current.toString(), orderCodAmount: order?.codAmount?.toString() ?? null, reason },
      });
      const after = await tx.codRecord.findUnique({ where: { id }, include: INCLUDE });
      // FIN-0006: saved with the change or not at all.
      await recordFinanceAudit(tx, user, {
        action: FINANCE_AUDIT_ACTIONS.COD_ADJUSTED,
        resourceType: 'cod_record',
        resourceId: id,
        companyId: existing.companyId,
        reason,
        before: { currentAmount: serialize(before!).currentAmount, orderCodAmount: order?.codAmount?.toString() ?? null },
        after: {
          currentAmount: serialize(after!).currentAmount,
          orderCodAmount: '0',
          adjustment: current.neg().toString(),
          kind: 'zeroed_after_delivery',
        },
      });
      return after;
    });

    this.realtime.emitCodUpdated(updated!.companyId, {
      orderId: updated!.omsOrderId,
      codRecordId: updated!.id,
      status: updated!.status,
    });
    return serialize(updated!);
  }

  /** D-146: set the COD of the order behind this COD record (see `setOrderCodAmount`). */
  async setAmount(id: string, user: AuthPrincipal, dto: SetCodAmountDto) {
    const rec = await this.prisma.codRecord.findUnique({ where: { id }, select: { omsOrderId: true, companyId: true } });
    if (!rec) throw new NotFoundException('COD record not found.');
    this.companyAccess.validateResourceOwnership(user, rec);
    return this.setOrderCodAmount(rec.omsOrderId, user, dto);
  }

  /**
   * D-146 (owner 2026-12-18): owner, admins, warehouse staff and finance change an order's COD at any
   * time, down to 0, with a reason; or take broken units off it at their order-line price. The order's
   * status, stock and fees do not change.
   * - With a COD record: an audited correction of the difference (as D-142), refused when the COD was
   *   paid in a settlement (Settled / Paid out), is closed, or sits on an Issued settlement (Q-04). On a
   *   Draft settlement it is allowed and the draft line follows on refresh (FIN-0104).
   * - Before the COD record exists: the order's COD amount changes (typed by hand), audited the same way.
   */
  async setOrderCodAmount(omsOrderId: string, user: AuthPrincipal, dto: SetCodAmountDto) {
    if (!canEditCodAmount(user.role)) throw new ForbiddenException(COD_EDIT_FORBIDDEN_MESSAGE);
    const reason = dto.reason?.trim() ?? '';
    if (reason.length < 3) throw new BadRequestException(COD_SET_REASON_MESSAGE);
    const head = await this.prisma.omsOrder.findUnique({
      where: { id: omsOrderId },
      select: { id: true, companyId: true },
    });
    if (!head) throw new NotFoundException('OMS order not found.');
    this.companyAccess.validateResourceOwnership(user, head);
    const broken = (dto.brokenUnits ?? []).filter((b) => Number(b.quantity) > 0);

    const result = await withTenantRls(this.prisma, user, async (tx) => {
      // Lock the order row so two saves cannot both apply their difference.
      await tx.$queryRaw`SELECT id FROM oms_orders WHERE id = ${omsOrderId}::uuid FOR UPDATE`;
      const order = await tx.omsOrder.findUnique({
        where: { id: omsOrderId },
        select: {
          id: true,
          companyId: true,
          status: true,
          paymentMethod: true,
          currency: true,
          codAmount: true,
          lines: { select: { productId: true, requestedQuantity: true, unitPrice: true } },
        },
      });
      if (!order) throw new NotFoundException('OMS order not found.');
      if (order.paymentMethod !== 'COD') {
        throw new InvalidStateException('Only a COD order has a COD amount. / فقط طلب الدفع عند الاستلام له مبلغ تحصيل.');
      }
      if (COD_EDIT_CLOSED_ORDER_STATUSES.includes(String(order.status))) {
        throw new InvalidStateException(
          `The COD can no longer be changed: the order is ${order.status}. / لا يمكن تعديل المبلغ: حالة الطلب ${order.status}.`,
        );
      }
      const record = await tx.codRecord.findUnique({ where: { omsOrderId }, include: INCLUDE });
      let current: Prisma.Decimal;
      if (record) {
        const block = codRecordAmountBlock(record.status);
        if (block) throw new InvalidStateException(block);
        const sums = await tx.codAdjustment.aggregate({ where: { codRecordId: record.id }, _sum: { amount: true } });
        current = record.originalAmount.plus(sums._sum.amount ?? 0);
      } else {
        current = order.codAmount ?? new Prisma.Decimal(0);
      }
      const deduction = broken.length ? brokenUnitsDeduction(order.lines, broken) : null;
      const next = resolveNewCodAmount({ current, typed: broken.length ? null : dto.amount, brokenDeduction: deduction });
      assertWholeLiraAmount(storedCurrency(record?.currency ?? order.currency), broken.length ? 'brokenUnits' : 'amount', next.toNumber());
      const diff = next.sub(current);
      const kind = broken.length ? 'broken_units' : 'set_amount';
      const payload = {
        previousAmount: current.toString(),
        newAmount: next.toString(),
        kind,
        reason,
        ...(broken.length ? { brokenUnits: broken.map((b) => ({ productId: b.productId, quantity: b.quantity })) } : {}),
      };

      if (record) {
        // Q-04: not while the COD is on an Issued settlement (a correction line is used there).
        await assertCodMayBeCorrected(tx, record.id);
        await tx.codAdjustment.create({ data: { codRecordId: record.id, amount: diff, reason, createdBy: user.id } });
      }
      await tx.omsOrder.update({
        where: { id: omsOrderId },
        data: { codAmount: next, codAmountManual: true },
      });
      await this.recordEvent(tx, {
        omsOrderId,
        companyId: order.companyId,
        eventType: 'cod.amount_set',
        createdBy: user.id,
        payload,
      });
      const after = record ? await tx.codRecord.findUnique({ where: { id: record.id }, include: INCLUDE }) : null;
      // FIN-0006: saved with the change or not at all.
      await recordFinanceAudit(tx, user, {
        action: FINANCE_AUDIT_ACTIONS.COD_ADJUSTED,
        resourceType: record ? 'cod_record' : 'oms_order',
        resourceId: record ? record.id : omsOrderId,
        companyId: order.companyId,
        reason,
        before: { currentAmount: current.toString(), orderCodAmount: order.codAmount?.toString() ?? null },
        after: {
          currentAmount: next.toString(),
          orderCodAmount: next.toString(),
          adjustment: diff.toString(),
          kind,
          ...(broken.length ? { brokenUnits: payload.brokenUnits } : {}),
        },
      });
      return { companyId: order.companyId, record: after, orderCodAmount: next.toString(), previousAmount: current.toString() };
    });

    if (result.record) {
      this.realtime.emitCodUpdated(result.companyId, {
        orderId: omsOrderId,
        codRecordId: result.record.id,
        status: result.record.status,
      });
    }
    return {
      omsOrderId,
      previousAmount: result.previousAmount,
      codAmount: result.orderCodAmount,
      codRecord: result.record ? serialize(result.record) : null,
    };
  }

  /**
   * Idempotent COD adjustment from a completed OMS return (negative amount). Used for retries;
   * the return flows call `applyReturnAdjustmentInTx` inside their own transaction (FIN-0046).
   */
  async createReturnAdjustment(params: {
    user: AuthPrincipal;
    omsReturnId: string;
    companyId: string;
    omsOrderId: string;
    amount: Prisma.Decimal;
    reason?: string;
  }) {
    const done = await withTenantRls(this.prisma, params.user, async (tx) => {
      const res = await applyReturnAdjustmentInTx(tx, {
        omsReturnId: params.omsReturnId,
        omsOrderId: params.omsOrderId,
        amount: params.amount,
        reason: params.reason,
        actor: params.user,
      });
      const order = await tx.omsOrder.findUnique({ where: { id: params.omsOrderId }, select: { status: true } });
      if (order?.status === OmsOrderStatus.returned) {
        await markCodReturnedInTx(tx, { omsOrderId: params.omsOrderId, actor: params.user, reason: 'oms_status_returned' });
      }
      return res;
    });
    if (!done) return null;
    const record = await this.prisma.codRecord.findUnique({ where: { id: done.codRecordId }, include: INCLUDE });
    if (record) {
      this.realtime.emitCodUpdated(record.companyId, { orderId: record.omsOrderId, codRecordId: record.id, status: record.status });
    }
    return record ? serialize(record) : null;
  }

  /** Marks COD as returned when the OMS order is fully returned (used for retries). */
  async markReturnedForOrder(omsOrderId: string, user: AuthPrincipal) {
    const done = await withTenantRls(this.prisma, user, (tx) =>
      markCodReturnedInTx(tx, { omsOrderId, actor: user, reason: 'oms_order_returned' }),
    );
    if (!done) return null;
    const record = await this.prisma.codRecord.findUniqueOrThrow({ where: { id: done.codRecordId }, include: INCLUDE });
    this.realtime.emitCodUpdated(record.companyId, { orderId: record.omsOrderId, codRecordId: record.id, status: record.status });
    return serialize(record);
  }
}

/** The export filter: the list filter, narrowed to the ticked records when there are any. */
export function codExportWhere(where: Prisma.CodRecordWhereInput, ids?: string[]): Prisma.CodRecordWhereInput {
  const unique = [...new Set((ids ?? []).map((id) => id.trim()).filter(Boolean))];
  return unique.length ? { AND: [where, { id: { in: unique } }] } : where;
}
