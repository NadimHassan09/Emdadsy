import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ListPageHeader, SectionContainer } from '@ds';
import { Icon } from '@ds5';

import { MONEY_QK, MoneyApi, type OrderCurrency, type OrderCurrencyStatus } from '../../api/money';
import { Button } from '../../components/Button';
import { formatTimestamp } from '../../components/shipping/format-timestamp';
import { TextField } from '../../components/TextField';
import { useToast } from '../../components/ToastProvider';
import { rateText } from '../../lib/exchange-rate';
import { useWmsTranslation } from '../../lib/ui-i18n';
import { serverText } from '../../lib/ui-text';
import { ltrText } from '../../../../shared/lib/money-text';

/** What the person types, so nobody switches by a slip of the finger. The server takes the same words. */
const WORD: Record<OrderCurrency, [en: string, ar: string]> = { SYP_NEW: ['lira', 'ليرة'], USD: ['dollar', 'دولار'] };

/** D-161: one switch for every shop. Orders that exist keep the currency they were made in. */
export function OrderCurrencyPage() {
  const { t } = useWmsTranslation();
  const status = useQuery({ queryKey: MONEY_QK.orderCurrency, queryFn: MoneyApi.orderCurrency });
  return (
    <div className="space-y-4 animate-enter">
      <ListPageHeader
        title={t(['Order currency', 'عملة الطلبات'])}
        icon="fa-coins"
        subtitle={t([
          'The currency of every new order, for all clients. Orders that exist keep theirs.',
          'عملة كل طلب جديد، لجميع العملاء. الطلبات الموجودة تبقى بعملتها.',
        ])}
      />
      {status.isLoading ? <p className="text-sm text-text-muted">{t(['Loading…', 'جارٍ التحميل…'])}</p> : null}
      {status.isError ? (
        <p className="text-sm text-status-danger-fg">{t(['Could not load the order currency.', 'تعذّر تحميل عملة الطلبات.'])}</p>
      ) : null}
      {status.data ? <SwitchCard key={status.data.currency} status={status.data} /> : null}
    </div>
  );
}

function SwitchCard({ status }: { status: OrderCurrencyStatus }) {
  const { t } = useWmsTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState('');
  const [accepted, setAccepted] = useState(false);

  const isLira = status.currency === 'SYP_NEW';
  const to: OrderCurrency = isLira ? 'USD' : 'SYP_NEW';
  const list = isLira ? undefined : status.checklist;
  const carriers = list?.dollarOnlyCarriers ?? [];
  const blocked = list ? !list.rate || list.waitingRate !== null || !list.released : false;
  const word = typed.trim();
  const wordIsRight = WORD[to].includes(word.toLowerCase());

  const change = useMutation({
    mutationFn: () => MoneyApi.switchOrderCurrency({ to, typed: word, acceptWarnings: accepted }),
    onSuccess: () => toast.success(isLira ? t(['New orders are in dollars.', 'الطلبات الجديدة بالدولار.']) : t(['New orders are in lira.', 'الطلبات الجديدة بالليرة.'])),
    onError: (err: Error) => toast.error(serverText(err.message)),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: MONEY_QK.orderCurrency }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    change.mutate();
  };

  return (
    <SectionContainer
      title={isLira ? t(['New orders are in lira', 'الطلبات الجديدة بالليرة']) : t(['New orders are in dollars', 'الطلبات الجديدة بالدولار'])}
      description={
        status.switchedAt
          ? t([
              `Since ${formatTimestamp(status.switchedAt)}${status.switchedBy ? `, by ${status.switchedBy}` : ''}`,
              `منذ ${formatTimestamp(status.switchedAt)}${status.switchedBy ? `، بواسطة ${status.switchedBy}` : ''}`,
            ])
          : undefined
      }
    >
      {list ? (
        <ul className="space-y-2 text-sm text-text-body">
          <Check ok={list.rate !== null}>
            {list.rate
              ? t([
                  `Exchange rate: ${rateText(list.rate.newSypPerUsd)} SYP for one dollar, since ${formatTimestamp(list.rate.since)}.`,
                  `سعر الصرف: ${ltrText(`${rateText(list.rate.newSypPerUsd)} SYP`)} لكل دولار، منذ ${formatTimestamp(list.rate.since)}.`,
                ])
              : t(['There is no exchange rate.', 'لا يوجد سعر صرف.'])}
          </Check>
          {list.waitingRate !== null ? (
            <Check ok={false}>
              {t([`A new rate (${rateText(list.waitingRate)}) waits for your answer.`, `سعر جديد (${rateText(list.waitingRate)}) بانتظار قرارك.`])}
            </Check>
          ) : null}
          {!list.released ? <Check ok={false}>{t(['Orders in lira are not released yet.', 'الطلبات بالليرة لم تُطلق بعد.'])}</Check> : null}
          {!list.rate || list.waitingRate !== null ? (
            <li>
              <Link to="/shipping/companies?tab=rate" className="font-medium text-brand-700 hover:underline">
                {t(['Open Exchange rate', 'افتح سعر الصرف'])}
              </Link>
            </li>
          ) : null}
          {carriers.length > 0 ? (
            <li>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
                <span>
                  {t([
                    `These carriers may not collect lira: ${carriers.join(', ')}. I will send lira orders with cash on delivery through another carrier.`,
                    `هذه الشركات لا تحصّل بالليرة: ${carriers.join('، ')}. سأرسل طلبات الليرة ذات الدفع عند الاستلام مع شركة أخرى.`,
                  ])}
                </span>
              </label>
            </li>
          ) : null}
        </ul>
      ) : null}

      <form className="flex flex-wrap items-end gap-3 border-t border-border-subtle pt-4" onSubmit={submit}>
        <div className="w-60">
          <TextField
            id="order-currency-word"
            label={t([`Type "${WORD[to][0]}" to confirm`, `اكتب «${WORD[to][1]}» للتأكيد`])}
            value={typed}
            autoComplete="off"
            onChange={(e) => setTyped(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={!wordIsRight || blocked || (carriers.length > 0 && !accepted)} loading={change.isPending}>
          {isLira
            ? t(['Switch new orders to dollars', 'حوّل الطلبات الجديدة إلى الدولار'])
            : t(['Switch new orders to lira', 'حوّل الطلبات الجديدة إلى الليرة'])}
        </Button>
      </form>
    </SectionContainer>
  );
}

function Check({ ok, children }: { ok: boolean; children: string }) {
  return (
    <li className="flex items-start gap-2">
      <span className={ok ? 'mt-0.5 text-status-success-fg' : 'mt-0.5 text-status-danger-fg'}>
        <Icon name={ok ? 'circle-check' : 'circle-x'} />
      </span>
      <span>{children}</span>
    </li>
  );
}
