import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Alert } from '@ds';
import { PillTabs } from '@ds5';

import { MoneyApi, type RateApiInput, type RateApiView } from '../../api/money';
import { apiReasonText, rateText } from '../../lib/exchange-rate';
import { useWmsTranslation } from '../../lib/ui-i18n';
import { serverText } from '../../lib/ui-text';
import { Button } from '../Button';
import { ConfirmModal } from '../ConfirmModal';
import { TextField } from '../TextField';
import { useToast } from '../ToastProvider';
import { ltrText } from '../../../../shared/lib/money-text';

/** Free, without a key, and it repeats the Central Bank's own numbers (checked 2026-12-28: 138.50 on both). */
const LIRASCOPE = {
  name: 'LiraScope',
  url: 'https://lirascope.syria-cloud.sy/api/v1/rates/latest?currencies=USD',
  path: 'cbsRates.0.sell',
  keyHeader: '',
  key: '',
  oldLira: false,
};

type RefusedError = Error & { code?: string; fields?: Record<string, string> };
type Kind = RateApiInput['kind'];

/** Where the rate is read from. Nothing can be used before a good test of exactly what is in the form. */
export function ExchangeRateApiForm({ saved, current, onSaved }: { saved: RateApiView; current: string | null; onSaved: () => void }) {
  const { t } = useWmsTranslation();
  const toast = useToast();
  const [kind, setKind] = useState<Kind>(saved.kind);
  const [own, setOwn] = useState({
    name: saved.name ?? '',
    url: saved.url ?? '',
    path: saved.path ?? '',
    keyHeader: saved.keyHeader ?? '',
    key: '',
    oldLira: saved.oldLira,
  });
  const [question, setQuestion] = useState<string | null>(null);

  const input = (values = own): RateApiInput => {
    if (kind === 'central_bank') return { kind };
    const { name, url, path, oldLira } = values;
    const keyHeader = values.keyHeader.trim();
    return {
      kind,
      name: name.trim(),
      url: url.trim(),
      path: path.trim(),
      ...(keyHeader ? { keyHeader, ...(values.key ? { key: values.key } : {}) } : {}),
      oldLira,
    };
  };

  const test = useMutation({ mutationFn: (body: RateApiInput) => MoneyApi.testApi(body) });
  const use = useMutation({
    mutationFn: async (expectedRate: string) => {
      await MoneyApi.saveApi(input());
      if (saved.mode !== 'api') await MoneyApi.setMode({ mode: 'api', expectedRate });
    },
    onSuccess: () => {
      toast.success(t(['The rate is read from the API now.', 'أصبح السعر يُقرأ من API.']));
      setQuestion(null);
      setOwn((values) => ({ ...values, key: '' }));
      test.reset();
      onSaved();
    },
    onError: (err: RefusedError) => {
      if (err.code === 'RATE_MOVED' && err.fields?.next) {
        setQuestion(err.fields.next);
        return;
      }
      setQuestion(null);
      toast.error(t(apiReasonText(err.code) ?? serverText(err.message)));
      onSaved();
    },
  });

  const change = (part: Partial<typeof own>) => {
    setOwn((values) => ({ ...values, ...part }));
    test.reset();
  };
  const field = (key: 'name' | 'url' | 'path' | 'keyHeader' | 'key') => ({
    id: `rate-api-${key}`,
    value: own[key],
    autoComplete: 'off',
    onChange: (e: { target: { value: string } }) => change({ [key]: e.target.value }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    test.mutate(input());
  };

  const read = test.data;
  const refusal = test.error as RefusedError | null;
  const reason = apiReasonText(refusal?.code);
  const divided = refusal?.code === 'RATE_API_OLD_LIRA' ? refusal.fields?.dividedRate : undefined;

  return (
    <form className="space-y-4" onSubmit={submit}>
      <PillTabs
        size="sm"
        label={t(['Where the rate is read from', 'من أين يُقرأ السعر'])}
        value={kind}
        onChange={(value) => {
          setKind(value as Kind);
          test.reset();
        }}
        items={[
          { value: 'central_bank', label: t(['Central Bank of Syria', 'مصرف سورية المركزي']) },
          { value: 'custom', label: t(['Add an API', 'إضافة API']) },
        ]}
      />

      {kind === 'custom' ? (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-wrap items-center gap-2 text-sm text-text-muted md:col-span-2">
            <span>{t(['If the Central Bank page stops answering:', 'إذا توقفت صفحة المصرف المركزي عن الرد:'])}</span>
            <Button type="button" size="sm" variant="secondary" onClick={() => change(LIRASCOPE)}>
              {t(['Fill in LiraScope', 'املأ بيانات LiraScope'])}
            </Button>
            <span>{t(["a free service that repeats the Central Bank's rate.", 'خدمة مجانية تعيد نشر سعر المصرف المركزي.'])}</span>
          </div>
          <TextField label={t(['Name', 'الاسم'])} required maxLength={80} {...field('name')} aria-label={t(['Name', 'الاسم'])} />
          <TextField
            label={t(['Address', 'العنوان'])}
            aria-label={t(['Address', 'العنوان'])}
            type="url"
            dir="ltr"
            required
            placeholder="https://"
            {...field('url')}
          />
          <TextField
            label={t(['Place of the number', 'مكان الرقم'])}
            aria-label={t(['Place of the number', 'مكان الرقم'])}
            dir="ltr"
            required
            placeholder="rates.SYP"
            hint={t(['Where the rate is in the answer, for example rates.SYP', 'مكان السعر داخل الرد، مثل rates.SYP'])}
            {...field('path')}
          />
          <div className="hidden md:block" />
          <TextField
            label={t(['Key name, if the service needs a key', 'اسم المفتاح، إن كانت الخدمة تحتاج إلى مفتاح'])}
            dir="ltr"
            placeholder="X-Api-Key"
            {...field('keyHeader')}
          />
          <TextField
            label={t(['Key', 'المفتاح'])}
            type="password"
            dir="ltr"
            placeholder={saved.hasKey ? t(['Saved', 'محفوظ']) : ''}
            disabled={!own.keyHeader.trim()}
            {...field('key')}
            autoComplete="new-password"
          />
          <label className="flex items-center gap-2 text-sm text-text-body md:col-span-2">
            <input type="checkbox" checked={own.oldLira} onChange={(e) => change({ oldLira: e.target.checked })} />
            {t(['This service counts in old lira: divide its number by 100', 'هذه الخدمة تحسب بالليرة القديمة: اقسم رقمها على 100'])}
          </label>
        </div>
      ) : null}

      {read ? (
        <Alert variant="success" compact>
          {t([
            `The API says ${rateText(read.newSypPerUsd)} SYP for one dollar${read.date ? `, bulletin of ${read.date}` : ''}.`,
            `السعر حسب API هو ${ltrText(`${rateText(read.newSypPerUsd)} SYP`)} لكل دولار${read.date ? `، نشرة ${read.date}` : ''}.`,
          ])}
        </Alert>
      ) : null}
      {refusal ? (
        <Alert variant="error" compact>
          <p>{t(reason ?? serverText(refusal.message))}</p>
          {divided ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="mt-2"
              onClick={() => {
                const values = { ...own, oldLira: true };
                setOwn(values);
                test.mutate(input(values));
              }}
            >
              {t([`Divide by 100 (${rateText(divided)})`, `اقسم على 100 (${rateText(divided)})`])}
            </Button>
          ) : null}
        </Alert>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" loading={test.isPending}>
          {t(['Test', 'اختبار'])}
        </Button>
        <Button type="button" disabled={!read || test.isPending} onClick={() => read && setQuestion(read.newSypPerUsd)}>
          {t(['Use this rate', 'استخدم هذا السعر'])}
        </Button>
      </div>

      <ConfirmModal
        open={question !== null}
        title={t(['Read the rate from this API?', 'قراءة السعر من هذا المصدر؟'])}
        confirmLabel={t(['Yes, use it', 'نعم، استخدمه'])}
        cancelLabel={t(['Cancel', 'إلغاء'])}
        loading={use.isPending}
        onConfirm={() => question && use.mutate(question)}
        onClose={() => setQuestion(null)}
      >
        {question
          ? t([
              `Now ${current ?? '—'}. The API says ${rateText(question)}. Use it?`,
              `الآن ${current ?? '—'}. السعر حسب API هو ${rateText(question)}. هل تستخدمه؟`,
            ])
          : null}
      </ConfirmModal>
    </form>
  );
}
