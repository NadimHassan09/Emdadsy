import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { activeNewSypPerUsd, currentOrderCurrency } from '../../common/money/money-settings';
import type { OrderCurrency } from '../../common/money/order-currency';
import { PrismaService } from '../../common/prisma/prisma.service';
import { mayCollectLira } from '../shipping/carrier-money';
import { FxRatesService, type RateView } from './fx-rates.service';
import { LIRA_RELEASE_READY } from './lira-ready';

export type SwitchChecklist = {
  /** Blocks when there is none. */
  rate: RateView | null;
  /** Blocks: a new rate that nobody accepted or refused yet. */
  waitingRate: string | null;
  /** A warning to tick: connected carriers that may not collect lira. */
  dollarOnlyCarriers: string[];
  /** Blocks in production until both halves of the lira are finished. */
  released: boolean;
};

export type OrderCurrencyStatus = {
  currency: OrderCurrency;
  switchedAt?: string | null;
  switchedBy?: string | null;
  checklist?: SwitchChecklist;
};

export type SwitchRequest = { to: OrderCurrency; typed: string; acceptWarnings: boolean };

/** What the person types, in the language of the screen, so nobody switches by a slip of the finger. */
const WORDS: Record<OrderCurrency, readonly string[]> = { SYP_NEW: ['ليرة', 'lira'], USD: ['دولار', 'dollar'] };

@Injectable()
export class OrderCurrencySwitchService {
  releaseReady = LIRA_RELEASE_READY;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rates: FxRatesService,
  ) {}

  /** Every staff form asks for the currency. Only a super admin sees the switch, its checklist and the rate. */
  async status(user: AuthPrincipal): Promise<OrderCurrencyStatus> {
    if (user.role !== 'super_admin') return this.forShop();
    const [s, rate, waiting, dollarOnlyCarriers] = await Promise.all([
      this.prisma.moneySettings.findUniqueOrThrow({ where: { id: 'default' } }),
      this.rates.current(),
      this.waitingRate(this.prisma),
      this.dollarOnlyCarriers(this.prisma),
    ]);
    const by = s.switchedBy
      ? await this.prisma.user.findUnique({ where: { id: s.switchedBy }, select: { fullName: true } })
      : null;
    return {
      currency: s.orderCurrency === 'SYP_NEW' ? 'SYP_NEW' : 'USD',
      switchedAt: s.switchedAt?.toISOString() ?? null,
      switchedBy: by?.fullName ?? null,
      checklist: { rate, waitingRate: waiting, dollarOnlyCarriers, released: this.released() },
    };
  }

  /** The currency and nothing else: no rate, no date, no name. */
  async forShop(): Promise<{ currency: OrderCurrency }> {
    return { currency: await currentOrderCurrency(this.prisma) };
  }

  async switchTo(request: SwitchRequest, user: AuthPrincipal): Promise<OrderCurrencyStatus> {
    const { to } = request;
    if (!WORDS[to].includes(request.typed.trim().toLowerCase())) {
      throw new BadRequestException({ code: 'WRONG_WORD', message: `Type the word "${WORDS[to][1]}". / اكتب كلمة «${WORDS[to][0]}».` });
    }
    // The row is locked: whoever comes second reads what the first one did.
    await this.rates.locked(async (tx) => {
      const from = await currentOrderCurrency(tx);
      if (from === to) throw refused('ALREADY_SWITCHED', 'It is already switched.', 'تم التبديل من قبل.');
      if (to === 'SYP_NEW') {
        if (!this.released()) throw refused('NOT_RELEASED', 'Orders in lira are not released yet.', 'الطلبات بالليرة لم تُطلق بعد.');
        if (!(await activeNewSypPerUsd(tx))) throw refused('NO_RATE', 'Set the exchange rate first.', 'حدّد سعر الصرف أولاً.');
        if (await this.waitingRate(tx)) {
          throw refused('RATE_WAITING', 'A new exchange rate waits for your answer.', 'يوجد سعر صرف جديد بانتظار قرارك.');
        }
        const carriers = await this.dollarOnlyCarriers(tx);
        if (carriers.length > 0 && !request.acceptWarnings) {
          throw refused('WARNINGS_NOT_ACCEPTED', `These carriers may not collect lira: ${carriers.join(', ')}.`, `هذه الشركات لا تحصّل بالليرة: ${carriers.join('، ')}.`);
        }
      }
      await tx.moneySettings.update({
        where: { id: 'default' },
        data: { orderCurrency: to, switchedAt: new Date(), switchedBy: user.id },
      });
      await this.rates.log(tx, user, 'order_currency_switched', { currency: from }, { currency: to });
    });
    return this.status(user);
  }

  private released(): boolean {
    return this.releaseReady || process.env.NODE_ENV !== 'production';
  }

  private async waitingRate(db: Pick<PrismaService, 'fxRate'>): Promise<string | null> {
    const row = await db.fxRate.findFirst({ where: { status: 'waiting_approval' }, orderBy: { createdAt: 'desc' } });
    return row?.newSypPerUsd.toString() ?? null;
  }

  private async dollarOnlyCarriers(db: Pick<PrismaService, 'shippingProvider'>): Promise<string[]> {
    const connected = await db.shippingProvider.findMany({
      where: { enabled: true, retiredAt: null, connection: { status: 'connected' } },
      select: { code: true, name: true, liraCodAllowed: true },
      orderBy: { name: 'asc' },
    });
    return connected.filter((p) => !mayCollectLira(p.code, p.liraCodAllowed)).map((p) => p.name);
  }
}

function refused(code: string, en: string, ar: string): ConflictException {
  return new ConflictException({ code, message: `${en} / ${ar}` });
}
