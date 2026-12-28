import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../common/prisma/prisma.service';
import { ListOrderIntakeLogsQueryDto } from './dto/list-order-intake-logs-query.dto';
import { ORDER_INTAKE_RETENTION_DAYS, intakeChanges, intakeCurrency, parseJsonOrNull } from './order-intake-record';

const SUMMARY_SELECT = {
  id: true,
  receivedAt: true,
  durationMs: true,
  channel: true,
  outcome: true,
  statusCode: true,
  companyId: true,
  actorId: true,
  actorRole: true,
  apiCredentialId: true,
  clientIp: true,
  requestId: true,
  omsOrderId: true,
  orderNumber: true,
  externalOrderId: true,
  recipientName: true,
  recipientPhone: true,
  codAmount: true,
  errorMessage: true,
} satisfies Prisma.OrderIntakeLogSelect;

const DETAIL_SELECT = {
  ...SUMMARY_SELECT,
  method: true,
  path: true,
  userAgent: true,
  forwardedFor: true,
  proxyIp: true,
  requestHeaders: true,
  contentType: true,
  contentLengthHeader: true,
  bytesReceived: true,
  contentEncoding: true,
  rawBody: true,
  rawBodyTruncated: true,
  parsedBody: true,
  processedBody: true,
  fileName: true,
  fileMime: true,
  fileSize: true,
  fileSha256: true,
  errorCode: true,
  errorFields: true,
  responseBody: true,
  transport: true,
} satisfies Prisma.OrderIntakeLogSelect;

type SummaryRow = Prisma.OrderIntakeLogGetPayload<{ select: typeof SUMMARY_SELECT }>;

/** D-149: staff read the order intake log; a daily job keeps 180 days. */
@Injectable()
export class OrderIntakeLogService {
  private readonly logger = new Logger(OrderIntakeLogService.name);

  constructor(private readonly prisma: PrismaService) {}

  async list(q: ListOrderIntakeLogsQueryDto) {
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const where: Prisma.OrderIntakeLogWhereInput = {};
    if (q.channel) where.channel = q.channel;
    if (q.outcome) where.outcome = q.outcome;
    if (q.companyId) where.companyId = q.companyId;
    if (q.from || q.to) {
      where.receivedAt = {
        ...(q.from ? { gte: new Date(q.from) } : {}),
        ...(q.to ? { lte: endOfDayIfDateOnly(q.to) } : {}),
      };
    }
    const term = q.q?.trim();
    if (term) {
      where.OR = [
        { requestId: term },
        { orderNumber: { contains: term, mode: 'insensitive' } },
        { externalOrderId: { contains: term, mode: 'insensitive' } },
        { recipientPhone: { contains: term } },
        { recipientName: { contains: term, mode: 'insensitive' } },
        { clientIp: term },
        // An import keeps its created order numbers in the answer.
        { channel: { in: ['client_import', 'admin_import'] }, responseBody: { contains: term, mode: 'insensitive' } },
      ];
    }
    const rows = await this.prisma.orderIntakeLog.findMany({
      where,
      select: SUMMARY_SELECT,
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, limit);
    return {
      items: await this.withCompanyNames(page),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  async detail(id: string) {
    const row = await this.prisma.orderIntakeLog.findUnique({ where: { id }, select: DETAIL_SELECT });
    if (!row) throw new NotFoundException('Log entry not found.');
    const [summary] = await this.withCompanyNames([row]);
    const received = parseJsonOrNull(row.rawBody);
    return {
      ...summary,
      method: row.method,
      path: row.path,
      userAgent: row.userAgent,
      forwardedFor: row.forwardedFor,
      proxyIp: row.proxyIp,
      requestHeaders: (row.requestHeaders ?? {}) as Record<string, string>,
      contentType: row.contentType,
      contentLengthHeader: row.contentLengthHeader === null ? null : Number(row.contentLengthHeader),
      bytesReceived: row.bytesReceived === null ? null : Number(row.bytesReceived),
      contentEncoding: row.contentEncoding,
      rawBody: row.rawBody,
      rawBodyTruncated: row.rawBodyTruncated,
      parsedBody: row.parsedBody,
      processedBody: row.processedBody,
      changes: received !== null && row.processedBody !== null ? intakeChanges(received, row.processedBody) : [],
      file:
        row.fileName !== null && row.fileSize !== null
          ? { name: row.fileName, mime: row.fileMime, size: row.fileSize, sha256: row.fileSha256 ?? '' }
          : null,
      errorCode: row.errorCode,
      errorFields: row.errorFields as Record<string, string> | null,
      responseBody: row.responseBody,
      transport: row.transport,
    };
  }

  async file(id: string): Promise<{ name: string; mime: string; content: Buffer }> {
    const row = await this.prisma.orderIntakeLog.findUnique({
      where: { id },
      select: { fileName: true, fileMime: true, fileContent: true },
    });
    if (!row?.fileContent) throw new NotFoundException('This log entry has no file.');
    return {
      name: row.fileName ?? 'orders.xlsx',
      mime: row.fileMime ?? 'application/octet-stream',
      content: Buffer.from(row.fileContent),
    };
  }

  /** Every day at 05:45 UTC: entries older than 180 days are deleted (they hold personal data). */
  @Cron('45 5 * * *')
  async purgeOld(): Promise<number> {
    const cutoff = new Date(Date.now() - ORDER_INTAKE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const { count } = await this.prisma.orderIntakeLog.deleteMany({ where: { receivedAt: { lt: cutoff } } });
    if (count > 0) this.logger.log(`order intake log: ${count} entries older than ${ORDER_INTAKE_RETENTION_DAYS} days deleted`);
    return count;
  }

  private async withCompanyNames<T extends SummaryRow>(rows: T[]) {
    const ids = [...new Set(rows.map((r) => r.companyId).filter((v): v is string => !!v))];
    const companies = ids.length
      ? await this.prisma.company.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
      : [];
    // The public API and the imports answer with the order number only: find its id for the link.
    const unlinked = rows.filter((r) => r.orderNumber && !r.omsOrderId);
    const orders = unlinked.length
      ? await this.prisma.omsOrder.findMany({
          where: { orderNumber: { in: unlinked.map((r) => r.orderNumber as string) } },
          select: { id: true, orderNumber: true },
        })
      : [];
    // Only the currency of each kept body, never the whole bodies: they can be large.
    const sent = rows.length
      ? await this.prisma.$queryRaw<Array<{ id: string; body: unknown }>>`
          SELECT id, jsonb_build_object('currency', parsed_body->'currency') AS body
            FROM order_intake_logs
           WHERE id = ANY(${rows.map((r) => r.id)}::uuid[]) AND jsonb_typeof(parsed_body) = 'object'`
      : [];
    const bodies = new Map(sent.map((r) => [r.id, r.body]));
    const orderIds = new Map(orders.map((o) => [o.orderNumber, o.id]));
    const names = new Map(companies.map((c) => [c.id, c.name]));
    return rows.map((r) => ({
      id: r.id,
      receivedAt: r.receivedAt.toISOString(),
      durationMs: r.durationMs,
      channel: r.channel,
      outcome: r.outcome,
      statusCode: r.statusCode,
      companyId: r.companyId,
      companyName: r.companyId ? (names.get(r.companyId) ?? null) : null,
      actorId: r.actorId,
      actorRole: r.actorRole,
      apiCredentialId: r.apiCredentialId,
      clientIp: r.clientIp,
      requestId: r.requestId,
      omsOrderId: r.omsOrderId ?? (r.orderNumber ? (orderIds.get(r.orderNumber) ?? null) : null),
      orderNumber: r.orderNumber,
      externalOrderId: r.externalOrderId,
      recipientName: r.recipientName,
      recipientPhone: r.recipientPhone,
      codAmount: r.codAmount,
      currency: intakeCurrency(r.channel, bodies.get(r.id)),
      errorMessage: r.errorMessage,
    }));
  }
}

function endOfDayIfDateOnly(v: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T23:59:59.999Z`) : new Date(v);
}
