import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Alert, SectionContainer } from '@ds';
import { PillTabs } from '@ds5';

import { MONEY_QK, MoneyApi, type RateHistoryRow, type RateMode, type RateSource, type RateView } from '../../api/money';
import { RATE_RANGE_TEXT, apiReasonText, isRateTyped, rateText } from '../../lib/exchange-rate';
import { useWmsTranslation, type LocalizedMessage } from '../../lib/ui-i18n';
import { serverText } from '../../lib/ui-text';
import { Button } from '../Button';
import { ConfirmModal } from '../ConfirmModal';
import { DataTable, type Column } from '../DataTable';
import { TextField } from '../TextField';
import { useToast } from '../ToastProvider';
import { ExchangeRateApiForm } from './ExchangeRateApiForm';
import { formatTimestamp } from './format-timestamp';

type RefusedError = Error & { code?: string; fields?: Record<string, string> };

const STATUS: Record<RateHistoryRow['status'], LocalizedMessage> = {
  usable: ['Used before', 'استُخدم سابقًا'],
  waiting_approval: ['Waiting for an answer', 'بانتظار القرار'],
  refused: ['Refused', 'مرفوض'],
};

function sourceText(row: { source: RateSource; sourceName: string | null }): LocalizedMessage {
  if (row.source === 'manual') return ['Typed by hand', 'أُدخل يدويًا'];
  if (row.source === 'cbs_bulletin') return ['Central Bank of Syria', 'مصرف سورية المركزي'];
  return row.sourceName ?? ['Own API', 'مصدر مضاف'];
}

/**
 * D-161: the one exchange rate, typed by hand or read from an API. A warehouse manager only reads it. The server
 * keeps every rule (20 to 2,000, the question above 25%); this screen says them before the request is made.
 */
export function ExchangeRatePanel({ canEdit }: { canEdit: boolean }) {
  const { t } = useWmsTranslation();
  const rate = useQuery({ queryKey: MONEY_QK.rate, queryFn: MoneyApi.rate });
  const history = useQuery({ queryKey: MONEY_QK.history, queryFn: MoneyApi.history });

  const columns: Column<RateHistoryRow>[] = [
    { header: t(['SYP for one dollar', 'ل.س لكل دولار']), accessor: (r) => <span className="tabular-nums">{rateText(r.newSypPerUsd)}</span> },
    {
      header: t(['Source', 'المصدر']),
      accessor: (r) => (
        <>
          {t(sourceText(r))}{' '}
          {r.bulletinDate ? <span className="whitespace-nowrap text-text-muted" dir="ltr">{r.bulletinDate}</span> : null}
        </>
      ),
    },
    {
      header: t(['State', 'الحالة']),
      accessor: (r) => (r.inUse ? <strong className="whitespace-nowrap text-status-success-fg">{t(['In use', 'مُستخدم الآن'])}</strong> : t(STATUS[r.status])),
    },
    { header: t(['By', 'بواسطة']), accessor: (r) => r.by ?? t(['Automatic check', 'الفحص التلقائي']) },
    { header: t(['Time', 'الوقت']), accessor: (r) => formatTimestamp(r.at) },
  ];

  return (
    <div className="space-y-4">
      <SectionContainer title={t(['Exchange rate', 'سعر الصرف'])}>
        {rate.isLoading ? (
          <p className="text-sm text-text-muted">{t(['Loading…', 'جارٍ التحميل…'])}</p>
        ) : rate.isError ? (
          <p className="text-sm text-status-danger-fg">{t(['Could not load the exchange rate.', 'تعذّر تحميل سعر الصرف.'])}</p>
        ) : (
          <>
            <CurrentRate rate={rate.data ?? null} />
            {canEdit ? <RateSettings rate={rate.data ?? null} /> : null}
          </>
        )}
      </SectionContainer>

      <DataTable
        title={t(['Rate history', 'سجل السعر'])}
        titleAs="h2"
        columns={columns}
        rows={history.data ?? []}
        rowKey={(r) => r.id}
        loading={history.isLoading}
        empty={t(['No rate was saved yet.', 'لم يُحفظ أي سعر بعد.'])}
      />
    </div>
  );
}

function CurrentRate({ rate }: { rate: RateView | null }) {
  const { t } = useWmsTranslation();
  if (!rate) {
    return (
      <Alert variant="warning" title={t(['No exchange rate yet', 'لا يوجد سعر صرف بعد'])}>
        {t(['Orders and settlements in lira need one.', 'الطلبات والتسويات بالليرة تحتاج إلى سعر.'])}
      </Alert>
    );
  }
  const number = rateText(rate.newSypPerUsd);
  const from: LocalizedMessage =
    rate.source === 'manual'
      ? rate.setBy
        ? [`Typed by hand by ${rate.setBy}`, `أدخله يدويًا ${rate.setBy}`]
        : ['Typed by hand', 'أُدخل يدويًا']
      : rate.source === 'cbs_bulletin'
        ? ['From the Central Bank of Syria', 'من مصرف سورية المركزي']
        : [`From ${rate.sourceName ?? 'an API'}`, `من ${rate.sourceName ?? 'مصدر مضاف'}`];
  return (
    <div className="space-y-1">
      <p className="text-xl font-semibold tabular-nums text-text-strong">
        {t([`${number} SYP for one dollar`, `${number} ل.س لكل دولار`])}
      </p>
      <p className="text-sm text-text-muted">
        {t(from)}, {formatTimestamp(rate.since)}
      </p>
      <p className="text-sm text-text-body">
        {t(['Used for every settlement, except one that has its own special rate.', 'يُستخدم في كل تسوية، إلا التي لها سعر خاص بها.'])}
      </p>
    </div>
  );
}

/** Super admins: by hand or from an API. Choosing a side only shows it; the switch turns on a clear yes. */
function RateSettings({ rate }: { rate: RateView | null }) {
  const { t } = useWmsTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: MONEY_QK.api, queryFn: MoneyApi.apiSettings });
  const [chosen, setChosen] = useState<RateMode | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: MONEY_QK.rate });
    // Older screens read the same rate from here.
    void queryClient.invalidateQueries({ queryKey: ['shipping', 'fx'] });
  };
  const decide = useMutation({
    mutationFn: ({ id, answer }: { id: string; answer: 'approve' | 'refuse' }) => MoneyApi.decide(id, answer),
    onSuccess: (_, { answer }) =>
      toast.success(answer === 'approve' ? t(['The new rate is in use.', 'السعر الجديد قيد الاستخدام.']) : t(['Refused. The rate stays.', 'رُفض. بقي السعر كما هو.'])),
    onError: (err: Error) => toast.error(serverText(err.message)),
    onSettled: refresh,
  });
  const checkNow = useMutation({
    mutationFn: MoneyApi.checkNow,
    onSuccess: ({ result }) => {
      if (result === 'changed') toast.success(t(['The rate was updated.', 'تم تحديث السعر.']));
      if (result === 'same') toast.success(t(['Checked. The rate is the same.', 'تم الفحص. السعر لم يتغير.']));
    },
    onError: (err: Error) => toast.error(serverText(err.message)),
    onSettled: refresh,
  });

  if (settings.isLoading) return null;
  if (!settings.data) {
    return <p className="text-sm text-status-danger-fg">{t(['Could not load the settings.', 'تعذّر تحميل الإعدادات.'])}</p>;
  }
  const { mode, waiting, error, lastGoodAt } = settings.data;
  const shown = chosen ?? mode;
  const number = rate ? rateText(rate.newSypPerUsd) : null;

  return (
    <div className="space-y-4 border-t border-border-subtle pt-4">
      {waiting ? (
        <Alert variant="warning" title={t(['A new rate waits for your answer', 'سعر جديد بانتظار قرارك'])}>
          <p>
            {t([
              `${t(sourceText(waiting))}: the rate would move from ${number ?? '—'} to ${rateText(waiting.newSypPerUsd)}, more than 25%. Until you answer, ${number ?? 'the old rate'} stays in use.`,
              `${t(sourceText(waiting))}: سيتغير السعر من ${number ?? '—'} إلى ${rateText(waiting.newSypPerUsd)}، أي أكثر من 25%. يبقى ${number ?? 'السعر القديم'} مستخدمًا حتى تقرر.`,
            ])}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: waiting.id, answer: 'approve' })}>
              {t(['Accept', 'قبول'])}
            </Button>
            <Button type="button" size="sm" variant="secondary" disabled={decide.isPending} onClick={() => decide.mutate({ id: waiting.id, answer: 'refuse' })}>
              {t(['Refuse', 'رفض'])}
            </Button>
          </div>
        </Alert>
      ) : null}

      <PillTabs
        label={t(['How the rate is set', 'طريقة تحديد السعر'])}
        value={shown}
        onChange={(value) => setChosen(value as RateMode)}
        items={[
          { value: 'manual', label: t(['By hand', 'يدوي']) },
          { value: 'api', label: t(['From an API', 'من API']) },
        ]}
      />

      {shown === 'manual' ? (
        <ManualRateForm readsApi={mode === 'api'} number={number} onSaved={refresh} />
      ) : (
        <>
          {mode === 'api' ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="text-sm text-text-body">
                {t(
                  settings.data?.kind === 'custom'
                    ? ['Read every 3 hours. Last good answer:', 'يُقرأ كل 3 ساعات. آخر رد سليم:']
                    : ['Read every hour. Last good answer:', 'يُقرأ كل ساعة. آخر رد سليم:'],
                )} {formatTimestamp(lastGoodAt)}
              </p>
              <Button type="button" size="sm" variant="secondary" loading={checkNow.isPending} onClick={() => checkNow.mutate()}>
                {t(['Check now', 'افحص الآن'])}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-text-body">
              {t(['The rate is still set by hand. Test an API, then use its rate.', 'السعر ما زال يُحدد يدويًا. اختبر مصدرًا ثم استخدم سعره.'])}
            </p>
          )}
          {mode === 'api' && error ? (
            <Alert variant="error" compact title={t(['The last check failed. The rate above stays in use.', 'فشل آخر فحص. يبقى السعر أعلاه مستخدمًا.'])}>
              {t(apiReasonText(error) ?? ['The rate could not be read.', 'تعذّرت قراءة السعر.'])}
            </Alert>
          ) : null}
          <ExchangeRateApiForm saved={settings.data} current={number} onSaved={refresh} />
        </>
      )}
    </div>
  );
}

function ManualRateForm({ readsApi, number, onSaved }: { readsApi: boolean; number: string | null; onSaved: () => void }) {
  const { t } = useWmsTranslation();
  const toast = useToast();
  const [typed, setTyped] = useState('');
  const [wrong, setWrong] = useState(false);
  const [question, setQuestion] = useState<{ current: string; next: string } | null>(null);

  const save = useMutation({
    mutationFn: (confirmBigChange?: true) => MoneyApi.saveRate({ newSypPerUsd: typed.trim(), confirmBigChange }),
    onSuccess: () => {
      toast.success(t(['Rate saved.', 'تم حفظ السعر.']));
      setTyped('');
      setQuestion(null);
      onSaved();
    },
    onError: (err: RefusedError) => {
      if (err.code === 'RATE_BIG_CHANGE' && err.fields) {
        setQuestion({ current: err.fields.current, next: err.fields.next });
        return;
      }
      setQuestion(null);
      if (err.code === 'RATE_RANGE') setWrong(true);
      else toast.error(serverText(err.message));
    },
  });
  const stopApi = useMutation({
    mutationFn: () => MoneyApi.setMode({ mode: 'manual' }),
    onSuccess: () => {
      toast.success(t(['The rate is set by hand now.', 'أصبح السعر يُحدد يدويًا.']));
      onSaved();
    },
    onError: (err: Error) => toast.error(serverText(err.message)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isRateTyped(typed)) save.mutate(undefined);
    else setWrong(true);
  };

  return (
    <>
      {readsApi ? (
        <div className="space-y-2">
          <p className="text-sm text-text-body">
            {t(['The rate comes from an API now. Saving a number here turns that off.', 'يأتي السعر الآن من API. حفظ رقم هنا يوقف ذلك.'])}
          </p>
          {number ? (
            <Button type="button" size="sm" variant="secondary" loading={stopApi.isPending} onClick={() => stopApi.mutate()}>
              {t([`Stop reading the API and keep ${number}`, `أوقف القراءة من API وأبقِ ${number}`])}
            </Button>
          ) : null}
        </div>
      ) : null}
      <form className="flex flex-wrap items-start gap-3" onSubmit={submit} noValidate>
        <div className="w-60">
          <TextField
            id="exchange-rate"
            label={t(['SYP for one dollar', 'ل.س لكل دولار'])}
            aria-label={t(['SYP for one dollar', 'ل.س لكل دولار'])}
            value={typed}
            placeholder={number ?? '138.50'}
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
      <ConfirmModal
        open={question !== null}
        title={t(['Is this rate right?', 'هل هذا السعر صحيح؟'])}
        confirmLabel={t(['Yes, this is right', 'نعم، هذا صحيح'])}
        cancelLabel={t(['Cancel', 'إلغاء'])}
        loading={save.isPending}
        onConfirm={() => save.mutate(true)}
        onClose={() => setQuestion(null)}
      >
        {question
          ? t([
              `The rate would move from ${rateText(question.current)} to ${rateText(question.next)} SYP for one dollar. That is more than 25%.`,
              `سيتغير السعر من ${rateText(question.current)} إلى ${rateText(question.next)} ل.س لكل دولار، أي أكثر من 25%.`,
            ])
          : null}
      </ConfirmModal>
    </>
  );
}
