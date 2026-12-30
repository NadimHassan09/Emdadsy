import { Alert } from '@ds';
import { StatusPill } from '@ds5';

import type { SettlementRate } from '../../api/settlements';
import { rateText } from '../../lib/exchange-rate';
import { SPECIAL_RATE_LABEL } from '../../lib/settlements';
import { ltrText } from '../../../../shared/lib/money-text';

/**
 * D-172: which exchange rate the lira amounts of a settlement are at. `counted`: the page has just counted the draft
 * again because the rate moved.
 */
export function SettlementRateNote({ rate, open, counted, isArabic }: { rate: SettlementRate; open: boolean; counted: boolean; isArabic: boolean }) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const at = t(`${rateText(rate.newSypPerUsd)} SYP for one dollar`, `${ltrText(`${rateText(rate.newSypPerUsd)} SYP`)} لكل دولار`);
  const note = (variant: 'info' | 'warning', text: string) => (
    <div data-testid="settlement-rate">
      <Alert variant={variant}>{text}</Alert>
    </div>
  );
  if (open && rate.moved && rate.now) {
    return note(
      'warning',
      t(
        `The SYP amounts are at ${at}. The exchange rate is now ${rateText(rate.now)}: they change when somebody who can edit opens this draft.`,
        `مبالغ الليرة السورية محسوبة على ${at}. سعر الصرف الآن ${rateText(rate.now)}: تتغير عندما يفتح المسودة من يملك صلاحية التعديل.`,
      ),
    );
  }
  if (open && rate.now === null) {
    return note(
      'warning',
      t(
        `There is no exchange rate now. The SYP amounts keep the last one: ${at}.`,
        `لا يوجد سعر صرف الآن. تبقى مبالغ الليرة السورية على آخر سعر: ${at}.`,
      ),
    );
  }
  if (open && counted && rate.from === 'global') {
    return note(
      'info',
      t(`The exchange rate is now ${at}. The SYP amounts were counted again.`, `سعر الصرف الآن ${at}. أعيد حساب مبالغ الليرة السورية.`),
    );
  }
  return (
    <div className="text-sm text-text-muted" data-testid="settlement-rate">
      {rate.fixedAt
        ? t(`Exchange rate: ${at}, fixed when this settlement was issued`, `سعر الصرف: ${at}، ثُبّت عند إصدار هذه التسوية`)
        : t(`Exchange rate: ${at}`, `سعر الصرف: ${at}`)}{' '}
      {rate.from === 'settlement' && <StatusPill tone="info" icon="badge-dollar">{t(SPECIAL_RATE_LABEL.en, SPECIAL_RATE_LABEL.ar)}</StatusPill>}
    </div>
  );
}
