import { useMutation } from '@tanstack/react-query';
import { useRef, useState, type ChangeEvent, type ReactElement } from 'react';

import { Alert, Button, Modal, Spinner } from '@ds';

import {
  choicesPayload,
  confirmImportLabel,
  previewStatusLabel,
  withPick,
  withoutPick,
  type ImportChoiceField,
  type ImportPicks,
  type ImportPreview,
} from '../../../shared/lib/order-import-preview';
import {
  ONLINE_ORDERS_IMPORT_ACCEPT,
  onlineOrdersTemplateNotice,
  templateProblemMessage,
  templateProblemOf,
  type TemplateProblem,
} from '../../../shared/lib/order-import-template';
import { isClientArabic } from '../lib/client-ui-language';
import {
  downloadClientImportTemplate,
  downloadImportErrors,
  importClientOrders,
  previewClientOnlineOrders,
  type ClientOrderImportKind,
  type ClientOrderImportSummary,
} from '../services/clientOrderImport';
import { ImportPreviewPanel } from './ImportPreviewPanel';

type Props = {
  kind: ClientOrderImportKind;
  open: boolean;
  onClose: () => void;
  onImported: () => void;
  disabled?: boolean;
  disabledReason?: string;
};

function kindTitle(kind: ClientOrderImportKind, isArabic: boolean): string {
  if (kind === 'oms') return isArabic ? 'استيراد الطلبات الإلكترونية' : 'Import online orders';
  if (kind === 'inbound') return isArabic ? 'استيراد طلبات الوارد' : 'Import inbound orders';
  return isArabic ? 'استيراد طلبات الصادر' : 'Import outbound orders';
}

export function ClientOrderImportModal({
  kind,
  open,
  onClose,
  onImported,
  disabled,
  disabledReason,
}: Props): ReactElement {
  const isArabic = isClientArabic();
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ClientOrderImportSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<TemplateProblem | null>(null);
  // M2-04: online orders are checked first; the trader's picks are sent with each check.
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [picks, setPicks] = useState<ImportPicks>({});
  const isOnline = kind === 'oms';
  const lang = isArabic ? 'ar' : 'en';

  const reset = () => {
    setFile(null);
    setResult(null);
    setError(null);
    setProblem(null);
    setPreview(null);
    setPicks({});
    if (inputRef.current) inputRef.current.value = '';
  };

  const close = () => {
    if (importMut.isPending) return;
    reset();
    onClose();
  };

  const templateMut = useMutation({
    mutationFn: () => downloadClientImportTemplate(kind),
    onError: (err: Error) => setError(err.message),
  });

  const previewMut = useMutation({
    mutationFn: ({ f, p }: { f: File; p: ImportPicks }) => previewClientOnlineOrders(f, choicesPayload(p)),
    onSuccess: (data) => {
      setPreview(data);
      setError(null);
      setProblem(null);
    },
    onError: (err: Error) => {
      setPreview(null);
      setProblem(templateProblemOf(err));
      setError(err.message);
    },
  });

  const check = (f: File, p: ImportPicks) => {
    setPicks(p);
    previewMut.mutate({ f, p });
  };

  const importMut = useMutation({
    mutationFn: (f: File) => importClientOrders(kind, f, isOnline ? choicesPayload(picks) : undefined),
    onSuccess: (data) => {
      setResult(data);
      setPreview(null);
      setError(null);
      setProblem(null);
      onImported();
    },
    onError: (err: Error) => {
      const p = templateProblemOf(err);
      // D-166: the whole file was refused, so nothing in it is ready any more.
      if (p) setPreview(null);
      setProblem(p);
      setError(err.message);
    },
  });

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const next = e.target.files?.[0] ?? null;
    setFile(next);
    setResult(null);
    setError(null);
    setProblem(null);
    setPreview(null);
    setPicks({});
    if (isOnline && next && !disabled) check(next, {});
  };

  const onPick = (row: number, field: ImportChoiceField, value: string) => {
    if (file) check(file, withPick(picks, row, field, value));
  };
  const onUndoPick = (row: number, field: ImportChoiceField) => {
    if (file) check(file, withoutPick(picks, row, field));
  };

  const busy = importMut.isPending || templateMut.isPending || previewMut.isPending;
  const notice = onlineOrdersTemplateNotice(lang);
  const problemText = problem ? templateProblemMessage(problem, lang) : null;
  const showPreview = isOnline && preview && !result;
  const canImport = isOnline ? !!file && !!preview && preview.ready > 0 && !result : !!file;
  const downloadButton = (label: string) => (
    <Button
      variant="secondary"
      size="sm"
      disabled={busy}
      loading={templateMut.isPending}
      onClick={() => templateMut.mutate()}
    >
      {label}
    </Button>
  );

  return (
    <Modal
      open={open}
      onClose={close}
      title={kindTitle(kind, isArabic)}
      widthClass="max-w-2xl"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={close} disabled={importMut.isPending}>
            {t('Close', 'إغلاق')}
          </Button>
          <Button
            variant="primary"
            disabled={!canImport || busy || disabled}
            loading={importMut.isPending}
            onClick={() => file && importMut.mutate(file)}
          >
            {showPreview ? confirmImportLabel(preview.ready, lang) : t('Import', 'استيراد')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {disabled ? (
          <Alert variant="warning">{disabledReason || t('Import is currently unavailable.', 'الاستيراد غير متاح حالياً.')}</Alert>
        ) : null}
        {isOnline ? (
          <Alert
            variant="info"
            title={notice.title}
            description={notice.body}
            action={downloadButton(t('Download template', 'تنزيل القالب'))}
          />
        ) : (
          <>
            <p className="text-sm text-text-muted">
              {kind === 'inbound'
                ? t(
                    'Upload a CSV/Excel file. Every row must be complete and valid (same rules as Create order). Invalid rows are rejected. Rows with the same order number become one order with multiple lines.',
                    'ارفع ملف CSV/Excel. يجب أن يكون كل صف مكتملًا وصحيحًا (نفس قواعد إنشاء الطلب). الصفوف غير الصالحة تُرفض. الصفوف بنفس رقم الطلب تُجمَّع في طلب واحد بعدة أصناف.',
                  )
                : t(
                    'Upload an Excel or CSV file. Multiple rows with the same order number become one order with multiple product lines.',
                    'ارفع ملف Excel أو CSV. الصفوف التي تحمل نفس رقم الطلب تُجمَّع في طلب واحد بعدة أصناف.',
                  )}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {downloadButton(t('Download template', 'تنزيل القالب'))}
            </div>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={
            isOnline
              ? ONLINE_ORDERS_IMPORT_ACCEPT
              : '.csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          }
          onChange={onFile}
          disabled={busy || disabled}
          className="block w-full text-sm text-text-body file:me-3 file:rounded-lg file:border-0 file:bg-surface-card-muted file:px-3 file:py-2 file:text-sm file:font-medium"
        />
        {file ? (
          <p className="text-xs text-text-muted">
            {file.name} ({Math.ceil(file.size / 1024)} KB)
          </p>
        ) : null}
        {problemText ? (
          <Alert
            variant="warning"
            title={problemText.title}
            description={problemText.body}
            action={downloadButton(t('Download the latest template', 'نزّل أحدث قالب'))}
          />
        ) : error ? (
          <Alert variant="error">{error}</Alert>
        ) : null}
        {isOnline && previewMut.isPending ? (
          <p className="flex items-center gap-2 text-xs text-text-muted">
            <Spinner size="sm" />
            {t('Checking your file…', 'جارٍ فحص ملفك…')}
          </p>
        ) : null}
        {showPreview ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label={t('Orders detected', 'الطلبات المكتشفة')} value={preview.ordersDetected} />
              <Stat label={previewStatusLabel('ready', lang)} value={preview.ready} />
              <Stat label={previewStatusLabel('needs_choice', lang)} value={preview.needsChoice} />
              <Stat label={previewStatusLabel('error', lang)} value={preview.withErrors} />
            </div>
            <ImportPreviewPanel
              preview={preview}
              lang={lang}
              picks={picks}
              busy={busy}
              onPick={onPick}
              onUndoPick={onUndoPick}
            />
            {preview.withErrors > 0 || preview.needsChoice > 0 ? (
              <p className="text-xs text-text-muted">
                {t(
                  'Only ready orders are imported. Fix the others in your file and upload it again, or pick the right names above.',
                  'تُستورد الطلبات الجاهزة فقط. صحّح الطلبات الأخرى في ملفك وارفعه من جديد، أو اختر الأسماء الصحيحة في الأعلى.',
                )}
              </p>
            ) : null}
          </div>
        ) : null}
        {result ? (
          <div className="space-y-3 rounded-lg border border-border-subtle p-4 text-sm">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Stat label={t('Total rows', 'إجمالي الصفوف')} value={result.totalRows} />
              <Stat label={t('Orders detected', 'الطلبات المكتشفة')} value={result.ordersDetected} />
              <Stat label={t('Created', 'تم الإنشاء')} value={result.created} />
              <Stat label={t('Invalid', 'غير صالح')} value={result.invalid} />
              <Stat label={t('Duplicate', 'مكرر')} value={result.duplicate} />
              {result.needsChoice ? (
                <Stat label={previewStatusLabel('needs_choice', lang)} value={result.needsChoice} />
              ) : null}
            </div>
            {result.errors.length > 0 ? (
              <Button
                variant="secondary"
                onClick={() => downloadImportErrors(kind, result.errors)}
              >
                {t('Download errors', 'تنزيل الأخطاء')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

function Stat({ label, value }: { label: string; value: number }): ReactElement {
  return (
    <div>
      <div className="text-xs text-text-muted">{label}</div>
      <div className="text-base font-semibold text-text-strong">{value}</div>
    </div>
  );
}
