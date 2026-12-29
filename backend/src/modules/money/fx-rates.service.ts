import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { activeNewSypPerUsd } from '../../common/money/money-settings';
import { PrismaService } from '../../common/prisma/prisma.service';
import { isBigChange, parseTypedRate } from './rate-rules';
import { closeCostsWithoutRate } from '../shipping/carrier-cost.store';

export type RateSource = 'manual' | 'cbs_bulletin' | 'api';
export type RateMode = 'manual' | 'api';

/** The rate in use, in NEW lira for one dollar ("138.5"). */
export type RateView = {
  newSypPerUsd: string;
  source: RateSource;
  /** The name of an own API; null for a typed rate and for the Central Bank. */
  sourceName: string | null;
  since: string;
  mode: RateMode;
  setBy: string | null;
};

export type RateHistoryRow = {
  id: string;
  newSypPerUsd: string;
  source: RateSource;
  sourceName: string | null;
  status: 'usable' | 'waiting_approval' | 'refused';
  /** The day of the Central Bank's bulletin. */
  bulletinDate: string | null;
  note: string | null;
  by: string | null;
  at: string;
  inUse: boolean;
};

type Tx = Prisma.TransactionClient;
type FxRow = Prisma.FxRateGetPayload<object>;

const ROW = { id: 'default' } as const;
/** The audit log names a record by a uuid; the settings row has none. */
const AUDIT_ID = '00000000-0000-4000-8000-0000000000e1';
/** `shipping_fx_settings.manual_rate` counts the old pound: 100 old = 1 new. */
const OLD_PER_NEW = 100;

/**
 * D-161: the one global exchange rate. Every way of setting it ends in `use()`, in one transaction that holds the
 * `money_settings` row, so the history, the rate in use and the number older code reads can never disagree.
 */
@Injectable()
export class FxRatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  async current(db: Tx = this.prisma): Promise<RateView | null> {
    const rate = await activeNewSypPerUsd(db);
    if (!rate) return null;
    const settings = await db.moneySettings.findUnique({ where: ROW });
    const row = settings?.activeRateId ? await db.fxRate.findUnique({ where: { id: settings.activeRateId } }) : null;
    const mode: RateMode = settings?.rateMode === 'api' ? 'api' : 'manual';
    // A program from before D-161 writes the number only: then nobody knows more about it than the time.
    if (!row || !row.newSypPerUsd.eq(rate)) {
      const fx = await db.shippingFxSettings.findUniqueOrThrow({ where: ROW, select: { updatedAt: true } });
      return { newSypPerUsd: rate.toString(), source: 'manual', sourceName: null, since: fx.updatedAt.toISOString(), mode, setBy: null };
    }
    return {
      newSypPerUsd: rate.toString(),
      source: row.source as RateSource,
      sourceName: row.source === 'api' ? row.note : null,
      since: (row.decidedAt ?? row.createdAt).toISOString(),
      mode,
      setBy: await this.nameOf(db, row.decidedBy ?? row.createdBy),
    };
  }

  /** The last 50 rates, newest first: used, waiting and refused. */
  async history(): Promise<RateHistoryRow[]> {
    const [rows, settings, rate] = await Promise.all([
      this.prisma.fxRate.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.moneySettings.findUnique({ where: ROW, select: { activeRateId: true } }),
      activeNewSypPerUsd(this.prisma),
    ]);
    const ids = [...new Set(rows.map((r) => r.decidedBy ?? r.createdBy).filter((id): id is string => id !== null))];
    const people = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } });
    const names = new Map(people.map((p) => [p.id, p.fullName]));
    return rows.map((r) => ({
      id: r.id,
      newSypPerUsd: r.newSypPerUsd.toString(),
      source: r.source as RateSource,
      sourceName: r.source === 'api' ? r.note : null,
      status: r.status as RateHistoryRow['status'],
      bulletinDate: r.bulletinDate?.toISOString().slice(0, 10) ?? null,
      note: r.source === 'api' ? null : r.note,
      by: names.get(r.decidedBy ?? r.createdBy ?? '') ?? null,
      at: r.createdAt.toISOString(),
      inUse: r.id === settings?.activeRateId && rate !== null && r.newSypPerUsd.eq(rate),
    }));
  }

  /** Types a rate by hand. This also turns the switch to "by hand". */
  async saveManual(
    typed: string,
    user: AuthPrincipal,
    opts: { note?: string; confirmBigChange?: boolean } = {},
  ): Promise<RateView> {
    const rate = parseTypedRate(typed);
    return this.locked(async (tx) => {
      const now = await activeNewSypPerUsd(tx);
      if (!opts.confirmBigChange && isBigChange(now, rate)) throw this.askFirst(now!, rate);
      const row = await tx.fxRate.create({
        data: { source: 'manual', newSypPerUsd: rate, status: 'usable', note: opts.note?.trim() || null, createdBy: user.id },
      });
      await this.dropWaiting(tx, user.id);
      await this.use(tx, row, 'manual', user, now);
      return (await this.current(tx))!;
    });
  }

  /** One change of the rate or its settings at a time. */
  locked<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM money_settings WHERE id = 'default' FOR UPDATE`;
      return fn(tx);
    });
  }

  /** Puts a saved rate in use. Call it inside `locked()`. `user` is null when the hourly check does it. */
  async use(tx: Tx, row: FxRow, mode: RateMode, user: AuthPrincipal | null, before: Prisma.Decimal | null): Promise<void> {
    await tx.moneySettings.update({ where: ROW, data: { activeRateId: row.id, rateMode: mode } });
    const manualRate = row.newSypPerUsd.times(OLD_PER_NEW);
    const written = { mode: 'manual', manualRate, updatedByUserId: user?.id ?? null, lastError: null };
    await tx.shippingFxSettings.upsert({ where: ROW, create: { ...ROW, ...written }, update: written });
    await closeCostsWithoutRate(tx, user?.id ?? null);
    await this.log(tx, user, 'exchange_rate_changed', { newSypPerUsd: before?.toString() ?? null }, {
      newSypPerUsd: row.newSypPerUsd.toString(),
      source: row.source,
      mode,
    });
  }

  /** A rate that waits for approval is over as soon as somebody decides otherwise. */
  async dropWaiting(tx: Tx, userId: string | null): Promise<void> {
    await tx.fxRate.updateMany({
      where: { status: 'waiting_approval' },
      data: { status: 'refused', decidedBy: userId, decidedAt: new Date() },
    });
  }

  async log(tx: Tx, user: AuthPrincipal | null, action: string, previousState: object | null, newState: object): Promise<void> {
    const row = { action, resourceType: 'money_settings', resourceId: AUDIT_ID, previousState, newState };
    await this.audit.logTx(
      tx,
      user
        ? this.audit.fromPrincipal(user, row)
        : { actorId: null, actorEmail: 'system@emdad.local', actorName: 'Hourly rate check', actorRole: 'system', ...row },
    );
  }

  /** 409 that carries both numbers, so the screen can ask with them. */
  askFirst(now: Prisma.Decimal, next: Prisma.Decimal): ConflictException {
    return new ConflictException({
      code: 'RATE_BIG_CHANGE',
      message:
        `The rate would move from ${now} to ${next}, more than 25%. Confirm it on the Exchange rate screen. / ` +
        `سيتغير السعر من ${now} إلى ${next}، أي أكثر من 25%. أكّد ذلك من شاشة سعر الصرف.`,
      fields: { current: now.toString(), next: next.toString() },
    });
  }

  private async nameOf(db: Tx, userId: string | null): Promise<string | null> {
    if (!userId) return null;
    return (await db.user.findUnique({ where: { id: userId }, select: { fullName: true } }))?.fullName ?? null;
  }
}
