import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import {
  BulkShippingJobView,
  BulkShippingPreviewLine,
  BulkShippingPreviewResult,
  ShippingApi,
} from '../../api/shipping';
import { Alert, Button as DsButton } from '@ds';
import { ConfirmModal } from '../ConfirmModal';
import { Modal } from '../Modal';
import { useToast } from '../ToastProvider';
import { QK } from '../../constants/query-keys';
import {
  parsePackedShipmentError,
  ShipmentErrorActions,
} from './ShipmentErrorActions';
import { isArabicUi, tr } from '../../lib/ui-text';
import { sumPerCurrency, totalTexts } from '../../../../shared/lib/currency-totals';
import { bilingualPart } from '../../../../shared/lib/bilingual';
import { moneyText } from '../../../../shared/lib/money-text';
import { formCurrency } from '../../../../shared/lib/order-form-currency';

type Step = 'review' | 'confirm' | 'progress' | 'results';

type Props = {
  open: boolean;
  outboundOrderIds: string[];
  onClose: () => void;
};

export function BulkShippingProcessingModal({ open, outboundOrderIds, onClose }: Props) {
  const toast = useToast();
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>('review');
  const [collectionFilter, setCollectionFilter] = useState<'all' | 'USD' | 'SYP'>('all');
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [jobId, setJobId] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [resultFilter, setResultFilter] = useState<'all' | 'succeeded' | 'failed'>('all');

  useEffect(() => {
    if (!open) {
      setStep('review');
      setSelections({});
      setJobId(null);
      setConfirmOpen(false);
      setResultFilter('all');
    }
  }, [open]);

  const previewQuery = useQuery({
    queryKey: ['shipping-bulk-preview', outboundOrderIds],
    queryFn: () => ShippingApi.bulkPreview(outboundOrderIds),
    enabled: open && outboundOrderIds.length > 0 && step === 'review',
    staleTime: 30_000,
  });

  useEffect(() => {
    const lines = previewQuery.data?.lines;
    if (!lines?.length) return;
    setSelections((prev) => {
      const next = { ...prev };
      for (const line of lines) {
        if (!next[line.outboundOrderId]) {
          next[line.outboundOrderId] = line.selectedProviderCode;
        }
      }
      return next;
    });
  }, [previewQuery.data]);

  const jobQuery = useQuery({
    queryKey: ['shipping-bulk-job', jobId],
    queryFn: () => ShippingApi.bulkGetJob(jobId!),
    enabled: !!jobId && (step === 'progress' || step === 'results'),
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      if (!status) return 1500;
      if (status === 'processing' || status === 'pending') return 1200;
      return false;
    },
  });

  useEffect(() => {
    const job = jobQuery.data;
    if (!job) return;
    if (
      job.status === 'completed' ||
      job.status === 'completed_with_errors' ||
      job.status === 'failed' ||
      job.status === 'cancelled'
    ) {
      setStep('results');
      qc.invalidateQueries({ queryKey: QK.outboundOrders });
    }
  }, [jobQuery.data, qc]);

  const confirmMut = useMutation({
    mutationFn: (items: Parameters<typeof ShippingApi.bulkConfirm>[0]) =>
      ShippingApi.bulkConfirm(items),
    onSuccess: (job) => {
      setConfirmOpen(false);
      setJobId(job.id);
      setStep('progress');
      toast.success(tr('Bulk shipping started.', 'بدأ الشحن الجماعي.'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const retryMut = useMutation({
    mutationFn: (input: {
      outboundOrderId: string;
      acknowledgeNoExternalShipment?: boolean;
    }) =>
      ShippingApi.bulkRetryItem(jobId!, input.outboundOrderId, {
        acknowledgeNoExternalShipment: input.acknowledgeNoExternalShipment,
      }),
    onSuccess: () => {
      toast.success(tr('Retry started.', 'بدأت إعادة المحاولة.'));
      setStep('progress');
      void jobQuery.refetch();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const labelsMut = useMutation({
    mutationFn: () => ShippingApi.bulkGetLabels(jobId!),
    onSuccess: (data) => {
      let printed = 0;
      for (const label of data.labels) {
        if (label.url) {
          window.open(label.url, '_blank', 'noopener,noreferrer');
          printed += 1;
        } else if (label.pdfBase64) {
          const bin = atob(label.pdfBase64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
          const blob = new Blob([bytes], { type: 'application/pdf' });
          const url = URL.createObjectURL(blob);
          window.open(url, '_blank', 'noopener,noreferrer');
          printed += 1;
        }
      }
      if (printed === 0) {
        toast.error(tr('No printable labels returned by the carrier API.', 'لم تُرجع واجهة الناقل أي ملصقات قابلة للطباعة.'));
      } else {
        toast.success(tr(`Opened ${printed} label(s).`, `تم فتح ${printed} ملصق.`));
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const preview = previewQuery.data;
  const estimated = useMemo(() => {
    const chosen = (preview?.lines ?? []).flatMap((line) => {
      const code = selections[line.outboundOrderId] ?? line.selectedProviderCode;
      const quote = line.quotes.find((q) => q.providerCode === code);
      if (quote) return [{ currency: quote.currency, amount: quote.price }];
      return code === line.recommendedProviderCode && line.recommendedPrice != null
        ? [{ currency: line.recommendedCurrency ?? 'USD', amount: line.recommendedPrice }]
        : [];
    });
    return totalTexts(sumPerCurrency(chosen), isArabicUi());
  }, [preview, selections]);

  const buildConfirmItems = () => {
    if (!preview) return [];
    return preview.lines.map((line) => {
      const code = selections[line.outboundOrderId] ?? line.selectedProviderCode;
      const quote = line.quotes.find((q) => q.providerCode === code);
      return {
        outboundOrderId: line.outboundOrderId,
        providerCode: code,
        quotedPrice: quote?.price ?? (code === line.recommendedProviderCode ? line.recommendedPrice : null),
        quotedCurrency:
          quote?.currency ??
          (code === line.recommendedProviderCode ? line.recommendedCurrency : null),
        recommendedProviderCode: line.recommendedProviderCode,
        serviceId: quote?.serviceId ?? null,
        deliveryType: quote?.deliveryType ?? null,
        ...(collectionFilter !== 'all' && formCurrency(line.codCurrency) === 'USD' ? { codCollectionCurrency: collectionFilter } : {}),
      };
    });
  };

  const job: BulkShippingJobView | undefined = jobQuery.data;
  const filteredItems = useMemo(() => {
    if (!job) return [];
    if (resultFilter === 'all') return job.items;
    if (resultFilter === 'succeeded') {
      return job.items.filter((i) => i.status === 'succeeded' || i.status === 'skipped');
    }
    return job.items.filter((i) => i.status === 'failed');
  }, [job, resultFilter]);

  const closeAllowed =
    step === 'review' ||
    step === 'results' ||
    (step === 'progress' &&
      job &&
      job.status !== 'processing' &&
      job.status !== 'pending');

  return (
    <>
      <Modal
        open={open}
        onClose={() => closeAllowed && onClose()}
        title={tr('Bulk Shipping Processing', 'معالجة الشحن الجماعي')}
        widthClass="max-w-5xl"
        footer={
          step === 'review' ? (
            <>
              <DsButton variant="secondary" onClick={onClose} disabled={confirmMut.isPending}>{tr('Cancel', 'إلغاء')}</DsButton>
              <DsButton
                variant="primary"
                disabled={!preview?.lines.length || previewQuery.isLoading || confirmMut.isPending}
                onClick={() => setConfirmOpen(true)}
              >{tr('Confirm Bulk Processing', 'تأكيد المعالجة الجماعية')}</DsButton>
            </>
          ) : step === 'progress' ? (
            <DsButton variant="secondary" onClick={onClose} disabled={!closeAllowed}>
              {closeAllowed ? tr('Close', 'إغلاق') : tr('Processing…', 'جارٍ المعالجة…')}
            </DsButton>
          ) : (
            <>
              <DsButton
                variant="secondary"
                onClick={() => labelsMut.mutate()}
                disabled={!jobId || labelsMut.isPending}
              >{tr('Print / Download Labels', 'طباعة / تنزيل الملصقات')}</DsButton>
              <DsButton variant="primary" onClick={onClose}>{tr('Done', 'تم')}</DsButton>
            </>
          )
        }
      >
        {step === 'review' && (
          <ReviewStep
            loading={previewQuery.isLoading}
            error={previewQuery.error as Error | null}
            preview={preview}
            selections={selections}
            estimated={estimated}
            onChangeProvider={(orderId, code) =>
              setSelections((prev) => ({ ...prev, [orderId]: code }))
            }
            onRetryPreview={() => void previewQuery.refetch()}
            collectionFilter={collectionFilter}
            onCollectionFilter={setCollectionFilter}
          />
        )}

        {step === 'progress' && job && (
          <div className="space-y-4">
            <p className="text-sm text-text-body">{tr('Creating shipments…', 'جارٍ إنشاء الشحنات…')}</p>
            <div className="h-3 w-full overflow-hidden rounded-full bg-surface-sunken">
              <div
                className="h-full rounded-full bg-brand transition-all"
                style={{ width: `${job.progressPercent}%` }}
              />
            </div>
            <p className="text-sm text-text-muted">
              {job.successCount + job.failedCount + job.skippedCount} / {job.totalCount}{tr(' processed · Successful: ', ' تمت معالجتها · الناجحة: ')}{job.successCount}{tr('· Failed: ', '· الفاشلة: ')}{job.failedCount}{tr('· Manual/skipped: ', '· اليدوية/المتخطاة: ')}{job.skippedCount}
            </p>
          </div>
        )}

        {step === 'results' && job && (
          <ResultsStep
            job={job}
            filter={resultFilter}
            items={filteredItems}
            onFilter={setResultFilter}
            onRetry={(id, opts) =>
              retryMut.mutate({
                outboundOrderId: id,
                acknowledgeNoExternalShipment: opts?.acknowledgeNoExternalShipment,
              })
            }
            retrying={retryMut.isPending}
          />
        )}
      </Modal>

      <ConfirmModal
        open={confirmOpen}
        title={tr('Confirm Bulk Shipping', 'تأكيد الشحن الجماعي')}
        confirmLabel={tr('Confirm & Create Shipments', 'تأكيد وإنشاء الشحنات')}
        cancelLabel={tr('Cancel', 'إلغاء')}
        loading={confirmMut.isPending}
        onClose={() => !confirmMut.isPending && setConfirmOpen(false)}
        onConfirm={() => confirmMut.mutate(buildConfirmItems())}
      >
        <p className="text-sm text-text-body">{tr('You are about to create shipments for ', 'أنت على وشك إنشاء شحنات لعدد ')}<strong>{outboundOrderIds.length}</strong>{tr(' order', ' طلب')}{outboundOrderIds.length === 1 ? '' : 's'}.
        </p>
        <p className="mt-2 text-sm text-text-body">{tr('Estimated total shipping cost:', 'إجمالي تكلفة الشحن التقديرية:')}{' '}
          <strong data-testid="bulk-estimate">{estimated.length ? estimated.map((text) => <bdi key={text} className="block">{text}</bdi>) : '—'}</strong>
        </p>
        <p className="mt-2 text-sm text-text-muted">{tr('The system will send these orders to their selected carriers. Orders already Waiting for Dispatch stay in that state — Dispatch is separate.', 'سيرسل النظام هذه الطلبات إلى الناقلين المحددين لها. الطلبات التي بانتظار الإرسال تبقى كذلك — الإرسال خطوة منفصلة.')}</p>
      </ConfirmModal>
    </>
  );
}

function ReviewStep(props: {
  loading: boolean;
  error: Error | null;
  preview?: BulkShippingPreviewResult;
  selections: Record<string, string>;
  estimated: string[];
  onChangeProvider: (orderId: string, code: string) => void;
  onRetryPreview: () => void;
  collectionFilter: 'all' | 'USD' | 'SYP';
  onCollectionFilter: (value: 'all' | 'USD' | 'SYP') => void;
}) {
  const {
    loading,
    error,
    preview,
    selections,
    estimated,
    onChangeProvider,
    onRetryPreview,
    collectionFilter,
    onCollectionFilter,
  } = props;

  if (loading) {
    return <p className="text-sm text-text-muted">{tr('Fetching quotes (no shipments are created)…', 'جارٍ جلب عروض الأسعار (لا تُنشأ شحنات)…')}</p>;
  }
  if (error) {
    return (
      <Alert variant="error" title={tr('Could not build bulk preview', 'تعذر بناء المعاينة الجماعية')} description={error.message}>
        <Alert.Action onClick={onRetryPreview}>{tr('Retry', 'إعادة المحاولة')}</Alert.Action>
      </Alert>
    );
  }
  if (!preview) return null;

  return (
    <div className="space-y-4">
      <p className="text-sm text-text-body">{tr('Selected orders: ', 'الطلبات المحددة: ')}<strong>{preview.lines.length}</strong>
      </p>
      <Alert
        variant="info"
        title={tr('Quotation only', 'عرض أسعار فقط')}
        description={tr('Opening this screen and fetching quotes does not create carrier shipments. Confirm Bulk Processing is required to send.', 'فتح هذه الشاشة وجلب الأسعار لا ينشئ شحنات. يلزم تأكيد المعالجة الجماعية للإرسال.')}
      />

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-text-body">{tr('COD / Collection currency', 'عملة الدفع عند الاستلام / التحصيل')}</span>
        {(['all', 'USD', 'SYP'] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => onCollectionFilter(value)}
            className={`rounded-lg border px-3 py-1 text-sm ${
              collectionFilter === value
                ? 'border-brand-500 bg-status-success-bg text-status-success-fg'
                : 'border-border-subtle text-text-muted'
            }`}
          >
            {value === 'all' ? tr('All', 'الكل') : value === 'SYP' ? tr('SYP', 'ل.س') : value}
          </button>
        ))}
      </div>
      <div className="max-h-[28rem] overflow-auto rounded-lg border border-border-subtle">
        <table className="min-w-full text-left text-sm">
          <thead className="sticky top-0 bg-surface-sunken text-text-muted">
            <tr>
              <th className="px-3 py-2 font-medium">{tr('Order', 'الطلب')}</th>
              <th className="px-3 py-2 font-medium">{tr('Weight', 'الوزن')}</th>
              <th className="px-3 py-2 font-medium">{tr('Volume', 'الحجم')}</th>
              <th className="px-3 py-2 font-medium">{tr('Carrier', 'الناقل')}</th>
              <th className="px-3 py-2 font-medium">{tr('Price', 'السعر')}</th>
            </tr>
          </thead>
          <tbody>
            {preview.lines.map((line) => (
              <ReviewRow
                key={line.outboundOrderId}
                line={line}
                providers={preview.selectableProviders}
                selected={selections[line.outboundOrderId] ?? line.selectedProviderCode}
                collectionFilter={collectionFilter}
                onChange={(code) => onChangeProvider(line.outboundOrderId, code)}
              />
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-sm text-text-body">
        {preview.lines.length}{tr(' Orders · Estimated Shipping Cost:', ' طلبات · تكلفة الشحن التقديرية:')}{' '}
        <strong data-testid="bulk-estimate">{estimated.length ? estimated.map((text) => <bdi key={text} className="block">{text}</bdi>) : '—'}</strong>
      </p>
    </div>
  );
}

function ReviewRow(props: {
  line: BulkShippingPreviewLine;
  providers: BulkShippingPreviewResult['selectableProviders'];
  selected: string;
  collectionFilter: 'all' | 'USD' | 'SYP';
  onChange: (code: string) => void;
}) {
  const { line, providers, selected, collectionFilter, onChange } = props;
  const visibleProviders = providers;
  const quote = line.quotes.find((q) => q.providerCode === selected);
  const price =
    quote?.price ??
    (selected === line.recommendedProviderCode ? line.recommendedPrice : null);
  const currency =
    quote?.currency ??
    (selected === line.recommendedProviderCode ? line.recommendedCurrency : null);

  return (
    <tr className="border-t border-border-subtle">
      <td className="px-3 py-2">
        <div className="font-mono text-text-strong">
          {line.omsOrderNumber || line.orderNumber}
        </div>
        <div className="text-xs text-text-faint">{line.companyName}</div>
      </td>
      <td className="px-3 py-2">{line.weightKg != null ? `${line.weightKg} kg` : '—'}</td>
      <td className="px-3 py-2">{line.volumeCbm != null ? `${line.volumeCbm} m³` : '—'}</td>
      <td className="px-3 py-2">
        <select
          className="input-premium w-full min-w-[10rem] rounded-md border border-border-strong bg-surface px-2 py-1 text-sm"
          value={selected}
          onChange={(e) => onChange(e.target.value)}
          aria-label={tr(`Carrier for ${line.orderNumber}`, `الناقل لـ ${line.orderNumber}`)}
        >
          {visibleProviders.map((p) => {
            // A carrier that returned no quote for this order cannot serve its address
            // (e.g. Babel has no coverage for Raqqa); never offer it for sending.
            const noQuote =
              p.code !== 'MANUAL' && p.connected && !line.quotes.some((q) => q.providerCode === p.code);
            return (
              <option
                key={p.code}
                value={p.code}
                disabled={p.code !== 'MANUAL' && (!p.connected || noQuote)}
              >
                {p.name}
                {p.code === line.recommendedProviderCode ? ' (recommended)' : ''}
                {p.code !== 'MANUAL' && !p.connected ? tr(' — not connected', ' — غير متصلة') : ''}
                {noQuote ? tr(' — not available for this address', ' — غير متاحة لهذا العنوان') : ''}
              </option>
            );
          })}
        </select>
        {line.codAmount != null ? (
          <div className="mt-1 text-xs text-text-faint">{tr('Order COD ', 'دفع الطلب عند الاستلام ')}<bdi>{moneyText(line.codAmount, line.codCurrency, isArabicUi() ? 'ar' : 'en')}</bdi>
            {collectionFilter !== 'all' && formCurrency(line.codCurrency) === 'USD' ? tr(` · send ${collectionFilter}`, ` · إرسال ${collectionFilter}`) : ''}
          </div>
        ) : null}
        {line.recommendationNote && !line.recommendedProviderCode ? (
          <div className="mt-1 text-xs text-text-faint">{bilingualPart(line.recommendationNote, isArabicUi())}</div>
        ) : null}
      </td>
      <td className="px-3 py-2 whitespace-nowrap">{moneyText(price, currency, isArabicUi() ? 'ar' : 'en')}</td>
    </tr>
  );
}

function ResultsStep(props: {
  job: BulkShippingJobView;
  filter: 'all' | 'succeeded' | 'failed';
  items: BulkShippingJobView['items'];
  onFilter: (f: 'all' | 'succeeded' | 'failed') => void;
  onRetry: (
    outboundOrderId: string,
    opts?: { acknowledgeNoExternalShipment?: boolean },
  ) => void;
  retrying: boolean;
}) {
  const { job, filter, items, onFilter, onRetry, retrying } = props;
  return (
    <div className="space-y-4">
      <Alert
        variant={job.failedCount > 0 ? 'warning' : 'success'}
        title={tr('Bulk Processing Complete', 'اكتملت المعالجة الجماعية')}
        description={tr(`Successful: ${job.successCount} · Failed: ${job.failedCount} · Manual/skipped: ${job.skippedCount}`, `الناجحة: ${job.successCount} · الفاشلة: ${job.failedCount} · اليدوية/المتخطاة: ${job.skippedCount}`)}
      />
      <p className="text-xs text-text-muted">{tr('Job #', 'المهمة رقم')}{job.id.slice(0, 8)}{tr(' · Status: ', ' · الحالة: ')}{job.status.replaceAll('_', ' ')}{tr(' · Orders remain Waiting for Dispatch until you complete Dispatch separately.', ' · تبقى الطلبات بانتظار الإرسال حتى تُكمل الإرسال بشكل منفصل.')}</p>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['all', tr('All', 'الكل')],
            ['succeeded', tr('View Successful Orders', 'عرض الطلبات الناجحة')],
            ['failed', tr('View Failed Orders', 'عرض الطلبات الفاشلة')],
          ] as const
        ).map(([key, label]) => (
          <DsButton
            key={key}
            size="sm"
            variant={filter === key ? 'primary' : 'secondary'}
            onClick={() => onFilter(key)}
          >
            {label}
          </DsButton>
        ))}
      </div>
      <div className="max-h-[22rem] overflow-auto rounded-lg border border-border-subtle">
        <table className="min-w-full text-left text-sm">
          <thead className="sticky top-0 bg-surface-sunken text-text-muted">
            <tr>
              <th className="px-3 py-2 font-medium">{tr('Order', 'الطلب')}</th>
              <th className="px-3 py-2 font-medium">{tr('Carrier', 'الناقل')}</th>
              <th className="px-3 py-2 font-medium">{tr('AWB', 'رقم البوليصة')}</th>
              <th className="px-3 py-2 font-medium">{tr('Status', 'الحالة')}</th>
              <th className="px-3 py-2 font-medium">{tr('Actions', 'الإجراءات')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-t border-border-subtle">
                <td className="px-3 py-2 font-mono">
                  {item.omsOrderNumber || item.orderNumber || item.outboundOrderId.slice(0, 8)}
                </td>
                <td className="px-3 py-2">{item.selectedProviderCode}</td>
                <td className="px-3 py-2 font-mono">{item.externalAwb || '—'}</td>
                <td className="px-3 py-2">
                  <div>{item.status}</div>
                  {item.lastErrorSafe ? (
                    <ShipmentErrorActions
                      outboundOrderId={item.outboundOrderId}
                      carrierCode={item.selectedProviderCode}
                      error={
                        parsePackedShipmentError(item.lastErrorSafe) ?? {
                          message: item.lastErrorSafe,
                          messageAr: item.lastErrorSafe,
                          field: '',
                          currentValue: '',
                          requiredAction: '',
                          requiredActionAr: '',
                          recoverable: false,
                          retrySafe: true,
                          category: 'provider',
                        }
                      }
                      busy={retrying}
                      onRetry={(opts) => onRetry(item.outboundOrderId, opts)}
                    />
                  ) : null}
                  {item.labelCapability === 'api' && item.externalAwb ? (
                    <div className="text-xs text-text-faint">{tr('Shipping label: Available to print', 'ملصق الشحن: متاح للطباعة')}</div>
                  ) : item.status === 'succeeded' ? (
                    <div className="text-xs text-text-faint">{tr('Shipping label: ', 'ملصق الشحن: ')}{item.labelCapability === 'carrier_provided' ? tr('Provided by carrier', 'يقدّمه الناقل') : tr('No shipping label available from carrier API', 'لا يتوفر ملصق شحن من واجهة الناقل')}
                    </div>
                  ) : null}
                </td>
                <td className="px-3 py-2">{item.status === 'failed' ? '' : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
