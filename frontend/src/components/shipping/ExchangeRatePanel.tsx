import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useState } from 'react';
import { SectionContainer } from '@ds';

import { ShippingApi } from '../../api/shipping';
import { useWmsTranslation } from '../../lib/ui-i18n';
import { Button } from '../Button';
import { TextField } from '../TextField';
import { useToast } from '../ToastProvider';
import { formatTimestamp } from './format-timestamp';

/** The platform stores the rate in old pounds per USD; the screen shows and takes new pounds (1 new = 100 old). */
const OLD_PER_NEW = 100;

/**
 * FIN-0221 (D-023, D-061): the USD/SYP rate is entered by a super admin. The automatic exchange-rate
 * module is retired; a rate fetched automatically before that is shown as read-only history.
 */
export function ExchangeRatePanel({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { t } = useWmsTranslation();
  const [rate, setRate] = useState('');
  const query = useQuery({
    queryKey: ['shipping', 'fx'],
    queryFn: () => ShippingApi.getFx(),
  });
  useEffect(() => {
    if (query.data?.manualRate != null) setRate(String(query.data.manualRate / OLD_PER_NEW));
  }, [query.data?.manualRate]);
  const saveManual = useMutation({
    mutationFn: () => ShippingApi.saveFx({ mode: 'manual', manualRate: Number(rate) * OLD_PER_NEW }),
    onSuccess: () => {
      toast.success(t(['Manual rate saved.', 'تم حفظ السعر اليدوي.']));
      void queryClient.invalidateQueries({ queryKey: ['shipping', 'fx'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });
  const fx = query.data;
  const newRate = fx?.activeRate != null ? fx.activeRate / OLD_PER_NEW : null;
  const history = fx?.retiredAutomaticRate ?? null;
  return (
    <SectionContainer
      title={t(['Exchange rates', 'أسعار الصرف'])}
      description={t([
        'Clients and invoices use USD only. The pound is used with carriers. 1 new SYP = 100 old SYP is fixed. Every SYP conversion uses the rate entered here; rates are not fetched automatically.',
        'العملاء والفواتير بالدولار فقط. الليرة تُستخدم مع الناقلين. 1 ليرة جديدة = 100 قديمة ثابتة. كل تحويل بالليرة يستخدم السعر المُدخل هنا؛ لا يُجلب السعر تلقائيًا.',
      ])}
    >
      {query.isLoading ? (
        <p className="text-sm text-text-muted">{t(['Loading…', 'جارٍ التحميل…'])}</p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-text-body">
            {t(['Active rate', 'السعر الحالي'])}:{' '}
            <strong>
              {newRate != null
                ? `1 USD = ${newRate.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${t(['new SYP', 'ليرة جديدة'])} = ${(fx?.activeRate ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 })} ${t(['old SYP', 'ليرة قديمة'])}`
                : '—'}
            </strong>
            {' · '}
            {t(['Manual', 'يدوي'])}
            {fx?.usable ? '' : ` · ${t(['No rate entered: SYP amounts cannot be converted', 'لا يوجد سعر: لا يمكن تحويل مبالغ الليرة'])}`}
          </p>
          <p className="text-sm text-text-muted">
            {t(['Last saved', 'آخر حفظ'])}: {formatTimestamp(fx?.lastSuccessfulAt)}
          </p>
          {history ? (
            <p className="text-sm text-text-muted">
              {t(['Old automatic rate (history only, not used)', 'السعر التلقائي القديم (للسجل فقط، غير مستخدم)'])}:{' '}
              1 USD = {(history.rate / OLD_PER_NEW).toLocaleString(undefined, { maximumFractionDigits: 2 })}{' '}
              {t(['new SYP', 'ليرة جديدة'])} · {formatTimestamp(history.at)}
            </p>
          ) : null}
          {canEdit ? (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                saveManual.mutate();
              }}
            >
              <TextField
                label={t(['Manual rate (new SYP per 1 USD)', 'سعر يدوي (ليرة جديدة لكل دولار)'])}
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                inputMode="decimal"
              />
              <Button type="submit" disabled={saveManual.isPending}>
                {t(['Save manual rate', 'حفظ السعر اليدوي'])}
              </Button>
            </form>
          ) : null}
        </div>
      )}
    </SectionContainer>
  );
}
