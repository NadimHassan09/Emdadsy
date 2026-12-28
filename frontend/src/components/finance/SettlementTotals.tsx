import type { ReactNode } from 'react';

import { Card } from '@ds';

import { moneyText } from '../../../../shared/lib/money-text';
import type { SettlementDetail, SettlementMoney } from '../../api/settlements';
import { adminOwesText } from '../../lib/settlements';

/** The totals of one currency of a settlement. */
function TotalsGrid({ money, isArabic }: { money: SettlementMoney; isArabic: boolean }) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  // Dollars read as they always did here; lira says that it is lira.
  const amount = (v: string) => (money.currency === 'USD' ? v : moneyText(v, money.currency, isArabic ? 'ar' : 'en'));
  return (
    <div className="grid grid-cols-2 gap-3 p-3 text-sm md:grid-cols-5">
      <div>{t('COD total', 'إجمالي التحصيل')}<div className="text-lg font-semibold">{amount(money.codTotal)}</div></div>
      <div>{t('Charges', 'الرسوم')}<div className="text-lg font-semibold">{amount(money.chargesTotal)}</div></div>
      <div>{t('Adjustments', 'التعديلات')}<div className="text-lg font-semibold">{amount(money.adjustmentsTotal)}</div></div>
      <div>{t('Net (client view)', 'الصافي (من جهة العميل)')}<div className="text-lg font-semibold" data-testid="settlement-net">{amount(money.net)}</div></div>
      <div className="md:col-span-1">
        {t('Result', 'النتيجة')}
        <div className="text-lg font-semibold" data-testid="settlement-owes">{adminOwesText(money.adminAmount, money.whoOwes, isArabic, money.currency)}</div>
      </div>
    </div>
  );
}

/** The heading of a currency, where a settlement has lira. */
export function partTitle(currency: string, isArabic: boolean): string {
  if (currency === 'USD') return isArabic ? 'طلبات الدولار (USD)' : 'Dollar orders (USD)';
  return isArabic ? 'طلبات الليرة السورية (ل.س)' : 'Syrian pound orders (SYP)';
}

/**
 * D-171: the totals and the statement of a settlement. In dollars alone it looks as it always did. With lira on it
 * there is one block per currency, lira first, and no line adds the two.
 */
export function SettlementTotals({
  settlement: s,
  isArabic,
  statement,
}: {
  settlement: SettlementDetail;
  isArabic: boolean;
  statement: (s: SettlementDetail['parts'][number]['statement'], part?: SettlementDetail['parts'][number]) => ReactNode;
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
      {s.parts.map((p) => (
        <Card key={p.currency}>
          <section data-testid={`settlement-part-${p.currency === 'USD' ? 'USD' : 'SYP'}`}>
            <h2 className="px-3 pt-3 font-semibold">{partTitle(p.currency, isArabic)}</h2>
            <TotalsGrid money={p} isArabic={isArabic} />
            <div className="p-3">{statement(p.statement, p)}</div>
          </section>
        </Card>
      ))}
    </>
  );
}
