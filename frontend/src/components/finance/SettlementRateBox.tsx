import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Card } from '@ds';
import { PillTabs } from '@ds5';

import { MONEY_QK, MoneyApi } from '../../api/money';
import { SettlementsApi, type SettlementDetail, type SettlementPart } from '../../api/settlements';
import { isRateTyped, RATE_RANGE_TEXT, rateSourceText, rateText } from '../../lib/exchange-rate';
import { adminOwesText } from '../../lib/settlements';
import { useWmsTranslation } from '../../lib/ui-i18n';
import { Button } from '../Button';
import { ConfirmModal } from '../ConfirmModal';
import { TextField } from '../TextField';
import { SettlementRateNote } from './SettlementRateNote';
import { ltrText } from '../../../../shared/lib/money-text';

type RefusedError = Error & { code?: string; fields?: Record<string, string> };
type Choice = 'global' | 'special';

const liraPart = (s: SettlementDetail): SettlementPart | undefined => s.parts.find((p) => p.currency === 'SYP_NEW');

/**
 * D-174: the exchange rate of one draft: the global one, or a special one that counts here and nowhere else. A super
 * admin chooses; other staff read it. The server keeps every rule and counts the amounts.
 */
export function SettlementRateBox({
  settlement: s,
  canEdit,
  canAdd,
  counted,
  isArabic,
  onSaved,
  onRefused,
}: {
  settlement: SettlementDetail;
  canEdit: boolean;
  canAdd: boolean;
  counted: boolean;
  isArabic: boolean;
  onSaved: (data: SettlementDetail) => void;
  onRefused: (err: unknown) => void;
}) {
  const { t } = useWmsTranslation();
  const special = s.rateChoice?.special ?? null;
  const global = s.rateChoice?.global ?? null;
  const [chosen, setChosen] = useState<Choice | null>(null);
  const [typed, setTyped] = useState('');
  const [wrong, setWrong] = useState(false);
  const [question, setQuestion] = useState<{ current: string; next: string } | null>(null);
  const [result, setResult] = useState<{ before: SettlementPart; now: SettlementPart } | null>(null);
  const shown = chosen ?? (special ? 'special' : 'global');

  const source = useQuery({ queryKey: MONEY_QK.rate, queryFn: MoneyApi.rate, enabled: canEdit && global !== null });
  const save = useMutation({
    mutationFn: (body: { newSypPerUsd: string | null; confirmBigChange?: true }) => SettlementsApi.setRate(s.id, body),
    onSuccess: (data) => {
      const before = liraPart(s);
      const now = liraPart(data);
      setResult(before && now ? { before, now } : null);
      setTyped('');
      setChosen(null);
      setQuestion(null);
      onSaved(data);
    },
    onError: (err: RefusedError) => {
      if (err.code === 'RATE_BIG_CHANGE' && err.fields) {
        setQuestion({ current: err.fields.current, next: err.fields.next });
        return;
      }
      setQuestion(null);
      if (err.code === 'RATE_RANGE') setWrong(true);
      else onRefused(err);
    },
  });

  // At a special rate the orders that waited for a rate are ready: the ones the builder itself would take.
  const eligible = useQuery({
    queryKey: ['finance', 'settlements', s.id, 'eligible'],
    queryFn: () => SettlementsApi.eligible(s.id),
    enabled: canAdd && special !== null && !liraPart(s),
  });
  const waiting = (eligible.data ?? []).filter(
    (i) => i.currency === 'SYP_NEW' && !i.ruleSnapshot?.flags?.some((f) => f === 'fee_not_fixed' || f === 'cod_corrected_before'),
  );
  const add = useMutation({
    mutationFn: () => SettlementsApi.addItems(s.id, waiting.map((i) => ({ sourceType: i.sourceType, sourceId: i.sourceId }))),
    onSuccess: onSaved,
    onError: onRefused,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isRateTyped(typed)) save.mutate({ newSypPerUsd: typed.trim() });
    else setWrong(true);
  };
  const globalText = global
    ? t([`Global rate: ${rateText(global)}`, `السعر العام: ${rateText(global)}`])
    : t(['Global rate: none', 'السعر العام: لا يوجد']);
  const owes = (p: SettlementPart) => adminOwesText(p.adminAmount, p.whoOwes, isArabic, p.currency);

  return (
    <Card>
      <div className="space-y-3 p-3 text-sm" data-testid="settlement-rate-box">
        <div className="font-medium">{t(['Exchange rate', 'سعر الصرف'])}</div>
        {s.rate ? (
          <SettlementRateNote rate={s.rate} open counted={counted} isArabic={isArabic} />
        ) : special ? (
          <SettlementRateNote rate={{ newSypPerUsd: special, now: special, from: 'settlement', fixedAt: null, moved: false }} open counted={false} isArabic={isArabic} />
        ) : null}

        {canEdit ? (
          <>
            <PillTabs
              label={t(['The rate of this settlement', 'سعر هذه التسوية'])}
              value={shown}
              onChange={(value) => {
                setChosen(value as Choice);
                setWrong(false);
              }}
              items={[
                { value: 'global', label: globalText },
                { value: 'special', label: t(['Special rate for this settlement', 'سعر خاص بهذه التسوية']) },
              ]}
            />
            {shown === 'global' ? (
              <div className="space-y-2">
                {source.data ? <p className="text-text-muted">{t(rateSourceText(source.data))}</p> : null}
                {global === null ? (
                  <p className="text-text-muted">
                    {t(['There is no exchange rate. A super admin sets it on the Carriers page.', 'لا يوجد سعر صرف. يحدده مدير النظام في صفحة الناقلون.'])}
                  </p>
                ) : special ? (
                  <Button size="sm" variant="secondary" loading={save.isPending} onClick={() => save.mutate({ newSypPerUsd: null })}>
                    {t(['Back to the global rate', 'العودة إلى السعر العام'])}
                  </Button>
                ) : null}
              </div>
            ) : (
              <form className="flex flex-wrap items-start gap-3" onSubmit={submit} noValidate>
                <div className="w-60">
                  <TextField
                    id="settlement-special-rate"
                    label={t(['SYP for one dollar', 'SYP لكل دولار'])}
                    aria-label={t(['SYP for one dollar', 'SYP لكل دولار'])}
                    value={typed}
                    placeholder={rateText(special ?? global ?? '138.5')}
                    inputMode="decimal"
                    autoComplete="off"
                    dir="ltr"
                    error={wrong ? t(RATE_RANGE_TEXT) : undefined}
                    hint={t(RATE_RANGE_TEXT)}
                    onChange={(e) => {
                      setTyped(e.target.value);
                      setWrong(false);
                    }}
                  />
                </div>
                <Button type="submit" className="mt-5" loading={save.isPending && !question}>
                  {t(['Save', 'حفظ'])}
                </Button>
              </form>
            )}
          </>
        ) : (
          <p className="text-text-muted">{globalText}</p>
        )}

        {result ? (
          <div data-testid="settlement-rate-result" role="status">
            <div className="text-text-muted">{t([`Before: ${owes(result.before)}`, `قبل: ${owes(result.before)}`])}</div>
            <div className="font-medium">{t([`Now: ${owes(result.now)}`, `الآن: ${owes(result.now)}`])}</div>
          </div>
        ) : null}

        {waiting.length > 0 && !liraPart(s) ? (
          <Button size="sm" loading={add.isPending} onClick={() => add.mutate()}>
            {t([`Add the SYP orders (${waiting.length})`, `إضافة طلبات الليرة السورية (${waiting.length})`])}
          </Button>
        ) : null}
      </div>

      <ConfirmModal
        open={question !== null}
        title={t(['Is this rate right?', 'هل هذا السعر صحيح؟'])}
        confirmLabel={t(['Yes, this is right', 'نعم، هذا صحيح'])}
        cancelLabel={t(['Cancel', 'إلغاء'])}
        loading={save.isPending}
        onConfirm={() => question && save.mutate({ newSypPerUsd: question.next, confirmBigChange: true })}
        onClose={() => setQuestion(null)}
      >
        {question
          ? t([
              `${rateText(question.next)} SYP for one dollar, while the global rate is ${rateText(question.current)}. That is more than 25% away.`,
              `${ltrText(`${rateText(question.next)} SYP`)} لكل دولار، بينما السعر العام ${rateText(question.current)}، أي بفارق أكثر من 25%.`,
            ])
          : null}
      </ConfirmModal>
    </Card>
  );
}
