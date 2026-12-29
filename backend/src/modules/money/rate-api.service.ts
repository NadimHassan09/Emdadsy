import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { activeNewSypPerUsd } from '../../common/money/money-settings';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { RateApiDto } from './dto/rate-api.dto';
import { FxRatesService, type RateMode, type RateSource } from './fx-rates.service';
import { readRate, type RateApi } from './rate-api';
import { RateApiError } from './rate-api.error';
import { isBigChange } from './rate-rules';

type Tx = Prisma.TransactionClient;
type Settings = Prisma.MoneySettingsGetPayload<object>;
type FxRow = Prisma.FxRateGetPayload<object>;
type Reading = Awaited<ReturnType<typeof readRate>>;

/** What a super admin sees of the API settings. The key itself is never here, only that there is one. */
export type RateApiView = {
  mode: RateMode;
  kind: 'central_bank' | 'custom';
  name: string | null;
  url: string | null;
  path: string | null;
  keyHeader: string | null;
  hasKey: boolean;
  oldLira: boolean;
  /** The last good answer. */
  lastGoodAt: string | null;
  /** Why the last try failed (a `RateApiErrorCode`); null after a good answer. */
  error: string | null;
  waiting: { id: string; newSypPerUsd: string; source: RateSource; sourceName: string | null; bulletinDate: string | null; at: string } | null;
};

export type CheckResult = { result: 'off' | 'same' | 'changed' | 'waiting' | 'failed' };

const ROW = { id: 'default' } as const;
const SILENT_MS = 5 * 24 * 60 * 60 * 1000;

const OWN_SERVICE_HOURS = 3;

/** D-161: where the rate is read from, the switch between "by hand" and "from an API", and the hourly check. */
@Injectable()
export class RateApiService {
  private readonly logger = new Logger(RateApiService.name);
  /** The one step that uses the network. */
  read: (api: RateApi) => Promise<Reading> = (api) => readRate(api);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rates: FxRatesService,
    private readonly encryption: EncryptionService,
    private readonly notifications: NotificationsService,
  ) {}

  async settings(): Promise<RateApiView> {
    const [s, waiting] = await Promise.all([
      this.prisma.moneySettings.findUniqueOrThrow({ where: ROW }),
      this.prisma.fxRate.findFirst({ where: { status: 'waiting_approval' }, orderBy: { createdAt: 'desc' } }),
    ]);
    return {
      mode: s.rateMode === 'api' ? 'api' : 'manual',
      kind: s.rateApiKind === 'custom' ? 'custom' : 'central_bank',
      name: s.rateApiName,
      url: s.rateApiUrl,
      path: s.rateApiPath,
      keyHeader: s.rateApiKeyHeader,
      hasKey: s.rateApiKeyEnc !== null,
      oldLira: s.rateApiOldLira,
      lastGoodAt: s.rateApiCheckedAt?.toISOString() ?? null,
      error: s.rateApiError,
      waiting: waiting && {
        id: waiting.id,
        newSypPerUsd: waiting.newSypPerUsd.toString(),
        source: waiting.source as RateSource,
        sourceName: waiting.source === 'api' ? waiting.note : null,
        bulletinDate: waiting.bulletinDate?.toISOString().slice(0, 10) ?? null,
        at: waiting.createdAt.toISOString(),
      },
    };
  }

  /** Reads and shows. Saves nothing. */
  async test(dto: RateApiDto): Promise<Reading> {
    const saved = await this.prisma.moneySettings.findUniqueOrThrow({ where: ROW });
    return this.ask(this.fromForm(dto, saved));
  }

  /** Saves where to read from, only after a good answer from there. */
  async save(dto: RateApiDto, user: AuthPrincipal): Promise<RateApiView> {
    const saved = await this.prisma.moneySettings.findUniqueOrThrow({ where: ROW });
    const api = this.fromForm(dto, saved);
    await this.ask(api);
    const data: Prisma.MoneySettingsUpdateInput =
      api.kind === 'central_bank'
        ? { rateApiKind: 'central_bank', rateApiError: null }
        : {
            rateApiKind: 'custom',
            rateApiName: api.name,
            rateApiUrl: api.url,
            rateApiPath: api.path,
            rateApiOldLira: api.oldLira,
            rateApiKeyHeader: api.key ? api.keyHeader : null,
            rateApiKeyEnc: api.key ? this.encryption.encrypt(api.key) : null,
            rateApiError: null,
          };
    await this.rates.locked(async (tx) => {
      const before = await tx.moneySettings.findUniqueOrThrow({ where: ROW });
      const after = await tx.moneySettings.update({ where: ROW, data });
      await this.rates.log(tx, user, 'exchange_rate_source_changed', auditOf(before), auditOf(after));
    });
    // The switch is already on "from an API": the new source counts now, not in an hour.
    if (saved.rateMode === 'api') await this.check(user);
    return this.settings();
  }

  /**
   * The switch. Turning to the API needs `expectedRate`, the number the person was asked about: if the API says
   * another one by now, the question is asked again.
   */
  async setMode(input: { mode: RateMode; expectedRate?: string }, user: AuthPrincipal): Promise<RateApiView> {
    if (input.mode === 'manual') {
      await this.rates.locked(async (tx) => {
        await tx.moneySettings.update({ where: ROW, data: { rateMode: 'manual', rateApiError: null } });
        await this.rates.dropWaiting(tx, user.id);
        await this.rates.log(tx, user, 'exchange_rate_mode_changed', null, { mode: 'manual' });
      });
      return this.settings();
    }
    if (!input.expectedRate) {
      throw new BadRequestException({ code: 'RATE_EXPECTED', message: 'Test the API first, then confirm its rate. / اختبر المصدر أولاً ثم أكّد السعر.' });
    }
    const saved = await this.prisma.moneySettings.findUniqueOrThrow({ where: ROW });
    const api = this.fromSettings(saved);
    const reading = await this.ask(api);
    if (!sameNumber(input.expectedRate, reading.newSypPerUsd)) {
      throw new ConflictException({
        code: 'RATE_MOVED',
        message: `The API says ${reading.newSypPerUsd} now. / يعطي المصدر الآن ${reading.newSypPerUsd}.`,
        fields: { next: reading.newSypPerUsd },
      });
    }
    await this.rates.locked(async (tx) => {
      if (!sameSource(saved, await tx.moneySettings.findUniqueOrThrow({ where: ROW }))) throw sourceChanged();
      const before = await activeNewSypPerUsd(tx);
      await this.rates.dropWaiting(tx, user.id);
      const row = await this.usableRow(tx, api, reading, user.id);
      await this.rates.use(tx, row, 'api', user, before);
      await tx.moneySettings.update({ where: ROW, data: { rateApiCheckedAt: new Date(), rateApiError: null } });
    });
    return this.settings();
  }

  /**
   * The hourly job. Another service than the Central Bank is read every 3 hours: free ones count the reads
   * (LiraScope: 300 a month), and the official rate moves once a day at most.
   */
  async scheduledCheck(now = new Date()): Promise<CheckResult> {
    if (now.getUTCHours() % OWN_SERVICE_HOURS !== 0) {
      const s = await this.prisma.moneySettings.findUniqueOrThrow({ where: ROW, select: { rateApiKind: true } });
      if (s.rateApiKind === 'custom') return { result: 'off' };
    }
    return this.check(null);
  }

  /**
   * Reads the API once and uses what it says. Nothing it can answer, and no silence, changes the rate wrongly: a
   * failure is stored and shown, and a move of more than 25% waits for a super admin.
   */
  async check(user: AuthPrincipal | null): Promise<CheckResult> {
    const asked = await this.prisma.moneySettings.findUniqueOrThrow({ where: ROW });
    if (asked.rateMode !== 'api') return { result: 'off' };
    let reading: Reading;
    let api: RateApi;
    try {
      api = this.fromSettings(asked);
      reading = await this.read(api);
    } catch (err) {
      await this.failed(asked, err);
      return { result: 'failed' };
    }

    const { result, waiting } = await this.rates.locked(async (tx) => {
      const now = await tx.moneySettings.findUniqueOrThrow({ where: ROW });
      // Somebody chose "by hand" or another source while this one was answering.
      if (now.rateMode !== 'api' || !sameSource(asked, now)) return { result: 'off' as const, waiting: null };
      await tx.moneySettings.update({ where: ROW, data: { rateApiCheckedAt: new Date(), rateApiError: null } });

      const current = await activeNewSypPerUsd(tx);
      const next = new Prisma.Decimal(reading.newSypPerUsd);
      if (current?.eq(next)) {
        await this.rates.dropWaiting(tx, null);
        return { result: 'same' as const, waiting: null };
      }
      const seen = await this.seen(tx, api, reading);
      if (seen?.status === 'refused') {
        // The same answer again. A person said no to it, so nobody is asked twice.
        return { result: 'same' as const, waiting: null };
      }
      if (seen?.status === 'waiting_approval') return { result: 'waiting' as const, waiting: null };
      await this.rates.dropWaiting(tx, null);
      if (!seen && isBigChange(current, next)) {
        const row = await tx.fxRate.create({ data: { ...rowOf(api, reading), status: 'waiting_approval', createdBy: null } });
        return { result: 'waiting' as const, waiting: { id: row.id, current: current!.toString(), next: next.toString() } };
      }
      const row = seen ?? (await tx.fxRate.create({ data: { ...rowOf(api, reading), status: 'usable', createdBy: user?.id ?? null } }));
      await this.rates.use(tx, row, 'api', user, current);
      return { result: 'changed' as const, waiting: null };
    });

    if (waiting) {
      await this.notifications.notifySuperAdmins({
        type: 'admin_rate_waiting',
        title: 'New exchange rate waiting',
        body: `The exchange rate would move from ${waiting.current} to ${waiting.next} SYP. It waits for your approval.`,
        referenceType: 'exchange_rate',
        referenceId: waiting.id,
      });
    }
    return { result };
  }

  async decide(id: string, answer: 'approve' | 'refuse', user: AuthPrincipal): Promise<RateApiView> {
    await this.rates.locked(async (tx) => {
      const row = await tx.fxRate.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Rate not found. / السعر غير موجود.');
      if (row.status !== 'waiting_approval') {
        throw new ConflictException({ code: 'RATE_NOT_WAITING', message: 'This rate was already decided. / تم البت في هذا السعر من قبل.' });
      }
      const decided = { decidedBy: user.id, decidedAt: new Date() };
      if (answer === 'refuse') {
        await tx.fxRate.update({ where: { id }, data: { status: 'refused', ...decided } });
        await this.rates.log(tx, user, 'exchange_rate_refused', null, { newSypPerUsd: row.newSypPerUsd.toString() });
        return;
      }
      const before = await activeNewSypPerUsd(tx);
      const usable = await tx.fxRate.update({ where: { id }, data: { status: 'usable', ...decided } });
      await this.rates.use(tx, usable, 'api', user, before);
    });
    return this.settings();
  }

  /** An answer for a person who waits for it: every reason has its own code, in Arabic and English on the screen. */
  private async ask(api: RateApi): Promise<Reading> {
    try {
      return await this.read(api);
    } catch (err) {
      if (!(err instanceof RateApiError)) throw err;
      throw new UnprocessableEntityException({
        code: `RATE_API_${err.code.toUpperCase()}`,
        message: err.message,
        ...(err.dividedRate ? { fields: { dividedRate: err.dividedRate } } : {}),
      });
    }
  }

  private async failed(asked: Settings, err: unknown): Promise<void> {
    const code = err instanceof RateApiError ? err.code : 'unreachable';
    this.logger.warn(`Exchange rate not read: ${code}`);
    await this.prisma.moneySettings.updateMany({ where: { ...ROW, rateMode: 'api' }, data: { rateApiError: code } });
    const lastGood = asked.rateApiCheckedAt;
    if (!lastGood || !asked.activeRateId || Date.now() - lastGood.getTime() <= SILENT_MS) return;
    await this.notifications.notifySuperAdmins({
      type: 'admin_rate_silent',
      title: 'Exchange rate not updated for 5 days',
      body: 'The exchange rate could not be read for 5 days. The last rate is still in use.',
      referenceType: 'exchange_rate',
      referenceId: asked.activeRateId,
      onceSince: lastGood,
    });
  }

  /** The form, with the saved key filled in only for the address it was saved for. */
  private fromForm(dto: RateApiDto, saved: Settings): RateApi {
    if (dto.kind === 'central_bank') return { kind: 'central_bank' };
    const api = { kind: 'custom' as const, name: dto.name!.trim(), url: dto.url!.trim(), path: dto.path!.trim(), oldLira: dto.oldLira === true };
    if (!dto.keyHeader) return api;
    if (dto.key) return { ...api, keyHeader: dto.keyHeader, key: dto.key };
    if (!saved.rateApiKeyEnc || hostOf(saved.rateApiUrl) !== hostOf(api.url)) {
      throw new BadRequestException({ code: 'RATE_KEY_NEEDED', message: 'Type the key for this address. / اكتب المفتاح الخاص بهذا العنوان.' });
    }
    return { ...api, keyHeader: dto.keyHeader, key: this.encryption.decrypt(saved.rateApiKeyEnc) };
  }

  private fromSettings(s: Settings): RateApi {
    if (s.rateApiKind !== 'custom') return { kind: 'central_bank' };
    return {
      kind: 'custom',
      name: s.rateApiName ?? '',
      url: s.rateApiUrl ?? '',
      path: s.rateApiPath ?? '',
      oldLira: s.rateApiOldLira,
      ...(s.rateApiKeyHeader && s.rateApiKeyEnc
        ? { keyHeader: s.rateApiKeyHeader, key: this.encryption.decrypt(s.rateApiKeyEnc) }
        : {}),
    };
  }

  /** The same answer, if it is already in the history: a bulletin by its day and price, an own API by its last answer. */
  private async seen(tx: Tx, api: RateApi, reading: Reading): Promise<FxRow | null> {
    if (api.kind === 'central_bank') {
      const { source, bulletinDate, sell } = rowOf(api, reading);
      return tx.fxRate.findFirst({ where: { source, bulletinDate, sell } });
    }
    const last = await tx.fxRate.findFirst({ where: { source: 'api', note: api.name }, orderBy: { createdAt: 'desc' } });
    return last && last.status !== 'usable' && last.newSypPerUsd.eq(reading.newSypPerUsd) ? last : null;
  }

  private async usableRow(tx: Tx, api: RateApi, reading: Reading, userId: string): Promise<FxRow> {
    const seen = await this.seen(tx, api, reading);
    if (!seen) return tx.fxRate.create({ data: { ...rowOf(api, reading), status: 'usable', createdBy: userId } });
    return tx.fxRate.update({ where: { id: seen.id }, data: { status: 'usable', decidedBy: userId, decidedAt: new Date() } });
  }
}

function rowOf(api: RateApi, reading: Reading) {
  const newSypPerUsd = new Prisma.Decimal(reading.newSypPerUsd);
  if (api.kind === 'custom') return { source: 'api', bulletinDate: null, sell: null, newSypPerUsd, note: api.name };
  return { source: 'cbs_bulletin', bulletinDate: new Date(`${reading.date}T00:00:00Z`), sell: newSypPerUsd, newSypPerUsd, note: null };
}

function sameNumber(a: string, b: string): boolean {
  return /^\d+(\.\d+)?$/.test(a.trim()) && new Prisma.Decimal(a.trim()).eq(b);
}

/** Where a key may go: the scheme, the name and the port. */
function hostOf(url: string | null): string | null {
  return url && URL.canParse(url) ? new URL(url).origin : null;
}

const SOURCE = ['rateApiKind', 'rateApiName', 'rateApiUrl', 'rateApiPath', 'rateApiKeyHeader', 'rateApiKeyEnc', 'rateApiOldLira'] as const;
const sameSource = (a: Settings, b: Settings) => SOURCE.every((k) => a[k] === b[k]);

function sourceChanged(): ConflictException {
  return new ConflictException({ code: 'RATE_SOURCE_CHANGED', message: 'Somebody changed the source meanwhile. Test it again. / تغيّر المصدر أثناء ذلك. اختبره مرة أخرى.' });
}

/** For the audit log, which more roles read: no key, and of the address only the site, because some carry a key. */
function auditOf(s: Settings): object {
  return { kind: s.rateApiKind, name: s.rateApiName, site: hostOf(s.rateApiUrl), path: s.rateApiPath, oldLira: s.rateApiOldLira, hasKey: s.rateApiKeyEnc !== null };
}
