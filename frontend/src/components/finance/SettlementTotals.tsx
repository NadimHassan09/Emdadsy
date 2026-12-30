import { useState, type ReactNode } from 'react';

import { Card } from '@ds';

import { moneyText } from '../../../../shared/lib/money-text';
import type { SettlementDetail, SettlementMoney, SettlementProfit } from '../../api/settlements';
import { adminOwesText } from '../../lib/settlements';
import { marginText } from '../../lib/shipping-fee-rates';
import { Button } from '../Button';
import { InDollars } from './SettlementStatementView';

type SettlementPart = SettlementDetail['parts'][number];

/** The totals of one currency of a settlement. */
function TotalsGrid({ money, isArabic }: { money: SettlementMoney & { chargesUsd?: string }; isArabic: boolean }) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  // Dollars read as they always did here; lira says that it is lira.
  const amount = (v: string) => (money.currency === 'USD' ? v : moneyText(v, money.currency, isArabic ? 'ar' : 'en'));
  return (
    <div className="grid grid-cols-2 gap-3 p-3 text-sm md:grid-cols-5">
      <div>{t('COD total', 'إجمالي التحصيل')}<div className="text-lg font-semibold">{amount(money.codTotal)}</div></div>
      <div>{t('Charges', 'الرسوم')}<div className="text-lg font-semibold" data-testid="settlement-charges">{amount(money.chargesTotal)}<InDollars amount={money.chargesUsd} /></div></div>
      <div>{t('Adjustments', 'التعديلات')}<div className="text-lg font-semibold">{amount(money.adjustmentsTotal)}</div></div>
      <div>{t('Net (client view)', 'الصافي (من جهة العميل)')}<div className="text-lg font-semibold" data-testid="settlement-net">{amount(money.net)}</div></div>
      <div className="md:col-span-1">
        {t('Result', 'النتيجة')}
        <div className="text-lg font-semibold" data-testid="settlement-owes">{adminOwesText(money.adminAmount, money.whoOwes, isArabic, money.currency)}</div>
      </div>
    </div>
  );
}

/** D-183: the profit on shipping. Both currencies are in it, so it is in dollars. */
function ShippingProfit({ profit, isArabic }: { profit: SettlementProfit; isArabic: boolean }) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const loss = Number(profit.profitUsd) < 0;
  return (
    <Card>
      <section data-testid="settlement-profit">
        <h2 className="px-3 pt-3 font-semibold">{t('Profit on shipping, in dollars (SYP and dollar orders together)', 'ربح الشحن بالدولار (طلبات الليرة والدولار معًا)')}</h2>
        <div className="grid grid-cols-2 gap-3 p-3 text-sm md:grid-cols-5">
          <div>{t('Shipping fees', 'رسوم الشحن')}<div className="text-lg font-semibold">{moneyText(profit.feeUsd, 'USD', 'en')}</div></div>
          <div>{t('Carrier cost', 'تكلفة الناقل')}<div className="text-lg font-semibold">{moneyText(profit.costUsd, 'USD', 'en')}</div></div>
          <div>
            {t('Profit', 'الربح')}
            <div className={`text-lg font-semibold ${loss ? 'text-red-700' : ''}`}>{marginText({ margin: profit.profitUsd, loss }, isArabic ? 'ar' : 'en')}</div>
          </div>
        </div>
        {profit.ordersWithoutCost > 0 && (
          <p className="px-3 pb-3 text-xs text-text-muted">
            {t(
              `${profit.ordersWithoutCost} order(s) have no carrier cost yet and are not counted here.`,
              `${profit.ordersWithoutCost} طلب بلا تكلفة ناقل بعد، وهو غير محسوب هنا.`,
            )}
          </p>
        )}
      </section>
    </Card>
  );
}

/** The heading of a currency, where a settlement has lira. */
export function partTitle(currency: string, isArabic: boolean): string {
  if (currency === 'USD') return isArabic ? 'طلبات الدولار (USD)' : 'Dollar orders (USD)';
  return isArabic ? 'طلبات الليرة السورية (SYP)' : 'Syrian pound orders (SYP)';
}

/**
 * D-175: the payment of one currency. Paid: its reference and date. Open: its own reference and button, when this
 * person may pay (`onPay`).
 */
function PartPayment({ part, pending, isArabic, onPay }: { part: SettlementPart; pending: boolean; isArabic: boolean; onPay?: (reference: string) => void }) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [reference, setReference] = useState('');
  if (part.payment) {
    return (
      <div className="px-3 pb-3 text-sm" data-testid="settlement-part-payment">
        {t('Paid', 'مدفوع')} · <bdi>{part.payment.reference}</bdi> · <bdi>{part.payment.paidAt.slice(0, 10)}</bdi>
      </div>
    );
  }
  if (!onPay) return null;
  return (
    <div className="flex flex-wrap items-end gap-3 px-3 pb-3" data-testid="settlement-part-payment">
      <label className="flex flex-col gap-1 text-sm">
        {t('Payment reference', 'مرجع الدفع')}
        <input
          className="rounded-md border border-border-subtle bg-surface px-2 py-1"
          maxLength={200}
          value={reference}
          onChange={(e) => setReference(e.target.value)}
        />
      </label>
      <Button disabled={!reference.trim() || pending} onClick={() => onPay(reference.trim())}>
        {part.currency === 'USD' ? t('Mark dollars paid (final)', 'تأكيد دفع الدولار (نهائي)') : t('Mark SYP paid (final)', 'تأكيد دفع الليرة السورية (نهائي)')}
      </Button>
      <p className="w-full text-xs text-text-muted">{t('The client sees the payment reference.', 'العميل يرى مرجع الدفع.')}</p>
    </div>
  );
}

/**
 * D-171: the totals and the statement of a settlement. In dollars alone it looks as it always did. With lira on it
 * there is one block per currency, lira first, and no line adds the two.
 */
export function SettlementTotals({
  settlement: s,
  isArabic,
  statement,
  pending = false,
  onPay,
}: {
  settlement: SettlementDetail;
  isArabic: boolean;
  statement: (s: SettlementPart['statement'], part?: SettlementPart) => ReactNode;
  pending?: boolean;
  /** D-175: given when a currency can be paid now. */
  onPay?: (currency: 'SYP' | 'USD', reference: string) => void;
}) {
  if (s.net !== null) {
    return (
      <>
        <Card>
          <TotalsGrid money={{ ...s, currency: 'USD' }} isArabic={isArabic} />
        </Card>
        {s.statement && (
          <Card>
            <div className="p-3">{statement(s.statement)}</div>
          </Card>
        )}
      </>
    );
  }
  return (
    <>
      {s.profit && <ShippingProfit profit={s.profit} isArabic={isArabic} />}
      {s.parts.map((p) => (
        <Card key={p.currency}>
          <section data-testid={`settlement-part-${p.currency === 'USD' ? 'USD' : 'SYP'}`}>
            <h2 className="px-3 pt-3 font-semibold">{partTitle(p.currency, isArabic)}</h2>
            <TotalsGrid money={p} isArabic={isArabic} />
            {s.parts.length > 1 && (
              <PartPayment
                part={p}
                pending={pending}
                isArabic={isArabic}
                onPay={onPay && ((reference) => onPay(p.currency === 'USD' ? 'USD' : 'SYP', reference))}
              />
            )}
            <div className="p-3">{statement(p.statement, p)}</div>
          </section>
        </Card>
      ))}
    </>
  );
}
