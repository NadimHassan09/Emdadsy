import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState, type ChangeEvent } from 'react';

import { Alert, Button, Spinner } from '@ds';

import {
  choicesPayload,
  confirmImportLabel,
  previewStatusLabel,
  withPick,
  withoutPick,
  type ImportChoiceField,
  type ImportPicks,
  type ImportPreview,
} from '../../../../shared/lib/order-import-preview';
import {
  ONLINE_ORDERS_IMPORT_ACCEPT,
  onlineOrdersTemplateNotice,
  templateProblemMessage,
  templateProblemOf,
  type TemplateProblem,
} from '../../../../shared/lib/order-import-template';
import { CompaniesApi } from '../../api/companies';
import {
  OmsApi,
} from '../../api/oms';
import { Combobox } from '../Combobox';
import { Modal } from '../Modal';
import { useToast } from '../ToastProvider';
import { useWmsTranslation } from '../../lib/ui-i18n';
import { QK } from '../../constants/query-keys';
import { OmsImportPreviewPanel } from './OmsImportPreviewPanel';

type Props = {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
};

function errorsToCsv(
  errors: Array<{ rowNumber: number; externalReference?: string | null; orderNumber?: string | null; field?: string | null; reason?: string; error?: string }>,
): string {
  const lines = ['row_number,external_reference,field,reason'];
  for (const e of errors) {
    const ref = (e.externalReference ?? e.orderNumber ?? '').replace(/"/g, '""');
    const field = (e.field ?? '').replace(/"/g, '""');
    const reason = (e.reason ?? e.error ?? '').replace(/"/g, '""');
    lines.push(`${e.rowNumber},"${ref}","${field}","${reason}"`);
  }
  return `﻿${lines.join('\n')}`;
}

function downloadText(filename: string, body: string): void {
  const blob = new Blob([body], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function OmsOrdersImportModal({ open, onClose, onImported }: Props) {
  const toast = useToast();
  const { t, isArabic } = useWmsTranslation();
  const lang = isArabic ? 'ar' : 'en';
  const inputRef = useRef<HTMLInputElement>(null);
  const [companyId, setCompanyId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<any | null>(null);
  const [problem, setProblem] = useState<TemplateProblem | null>(null);
  const [downloading, setDownloading] = useState(false);
  // M2-04: the file is checked first; the admin's picks are sent with each check.
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [picks, setPicks] = useState<ImportPicks>({});

  const companiesQuery = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
    enabled: open,
  });

  const companyOptions =
    companiesQuery.data?.map((c) => ({ value: c.id, label: c.name })) ?? [];

  const clearFile = () => {
    setFile(null);
    setResult(null);
    setProblem(null);
    setPreview(null);
    setPicks({});
    if (inputRef.current) inputRef.current.value = '';
  };

  const reset = () => {
    setCompanyId('');
    clearFile();
  };

  const downloadTemplate = () => {
    if (!companyId) return;
    setDownloading(true);
    OmsApi.downloadImportTemplate(companyId)
      .catch((err: Error) => toast.error(err.message))
      .finally(() => setDownloading(false));
  };

  const close = () => {
    if (importMut.isPending) return;
    reset();
    onClose();
  };

  const previewMut = useMutation({
    mutationFn: ({ f, p }: { f: File; p: ImportPicks }) =>
      OmsApi.previewImport(f, companyId, choicesPayload(p)),
    onSuccess: (data) => {
      setPreview(data);
      setProblem(null);
    },
    onError: (err: Error) => {
      setPreview(null);
      const p = templateProblemOf(err);
      setProblem(p);
      if (!p) toast.error(err.message);
    },
  });

  const check = (f: File, p: ImportPicks) => {
    setPicks(p);
    previewMut.mutate({ f, p });
  };

  const importMut = useMutation({
    mutationFn: (f: File) => OmsApi.importOrders(f, companyId, choicesPayload(picks)),
    onSuccess: (data: any) => {
      setResult(data);
      setPreview(null);
      const imported = data.imported ?? data.created ?? 0;
      const failed = data.failed ?? data.invalid ?? 0;
      toast.success(
        t([
          `Imported ${imported} order(s). Failed: ${failed}.`,
          `تم استيراد ${imported} طلب/طلبات. فشل: ${failed}.`,
        ]),
      );
      setProblem(null);
      onImported();
    },
    onError: (err: Error) => {
      const p = templateProblemOf(err);
      // D-166: the whole file was refused, so nothing in it is ready any more.
      if (p) setPreview(null);
      setProblem(p);
      if (!p) toast.error(err.message);
    },
  });

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const next = e.target.files?.[0] ?? null;
    setFile(next);
    setResult(null);
    setProblem(null);
    setPreview(null);
    setPicks({});
    if (next && companyId) check(next, {});
  };

  const onCompany = (id: string) => {
    // The preview and picks belong to one client's file.
    if (id !== companyId) clearFile();
    setCompanyId(id);
  };

  const onPick = (row: number, field: ImportChoiceField, value: string) => {
    if (file) check(file, withPick(picks, row, field, value));
  };
  const onUndoPick = (row: number, field: ImportChoiceField) => {
    if (file) check(file, withoutPick(picks, row, field));
  };

  const busy = importMut.isPending || previewMut.isPending;
  const notice = onlineOrdersTemplateNotice(lang);
  const problemText = problem ? templateProblemMessage(problem, lang) : null;
  const showPreview = preview && !result;
  const downloadButton = (label: string) => (
    <Button
      variant="secondary"
      size="sm"
      disabled={!companyId || busy || downloading}
      loading={downloading}
      onClick={downloadTemplate}
    >
      {label}
    </Button>
  );

  return (
    <Modal
      open={open}
      onClose={close}
      title={t(['Import OMS orders', 'استيراد طلبات OMS'])}
      widthClass="max-w-2xl"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={close} disabled={importMut.isPending}>
            {t(['Close', 'إغلاق'])}
          </Button>
          <Button
            variant="primary"
            disabled={!file || !companyId || !showPreview || preview.ready === 0 || busy}
            loading={importMut.isPending}
            onClick={() => file && importMut.mutate(file)}
          >
            {showPreview ? confirmImportLabel(preview.ready, lang) : t(['Import', 'استيراد'])}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-sm text-text-body">
        <p className="text-text-muted">
          {t([
            "Pick the client first. The template lists that client's products, so each client gets their own copy.",
            'اختر العميل أولاً. القالب يعرض منتجات هذا العميل، لذلك لكل عميل نسخته الخاصة.',
          ])}
        </p>

        <div className="min-w-0">
          <Combobox
            label={t(['Client company', 'شركة العميل'])}
            value={companyId}
            onChange={onCompany}
            options={companyOptions}
            placeholder={t(['Select company…', 'اختر الشركة…'])}
            disabled={busy}
            dropdownInFlow
          />
        </div>

        <Alert
          variant="info"
          title={notice.title}
          description={notice.body}
          action={downloadButton(t(['Download client template', 'تنزيل قالب العميل']))}
        />

        <div>
          <input
            ref={inputRef}
            type="file"
            accept={ONLINE_ORDERS_IMPORT_ACCEPT}
            disabled={!companyId || busy}
            onChange={onFile}
          />
        </div>

        {problemText ? (
          <Alert
            variant="warning"
            title={problemText.title}
            description={problemText.body}
            action={downloadButton(t(['Download the latest template', 'نزّل أحدث قالب']))}
          />
        ) : null}

        {previewMut.isPending ? (
          <p className="flex items-center gap-2 text-xs text-text-muted">
            <Spinner size="sm" />
            {t(['Checking the file…', 'جارٍ فحص الملف…'])}
          </p>
        ) : null}

        {showPreview ? (
          <div className="space-y-3">
            <p className="text-text-muted">
              {t(['Orders detected', 'الطلبات المكتشفة'])}: {preview.ordersDetected} ·{' '}
              {previewStatusLabel('ready', lang)}: {preview.ready} ·{' '}
              {previewStatusLabel('needs_choice', lang)}: {preview.needsChoice} ·{' '}
              {previewStatusLabel('error', lang)}: {preview.withErrors}
            </p>
            <OmsImportPreviewPanel
              preview={preview}
              lang={lang}
              picks={picks}
              busy={busy}
              onPick={onPick}
              onUndoPick={onUndoPick}
            />
            {preview.withErrors > 0 || preview.needsChoice > 0 ? (
              <p className="text-xs text-text-muted">
                {t([
                  'Only ready orders are imported. Fix the others in the file and upload it again, or pick the right names above.',
                  'تُستورد الطلبات الجاهزة فقط. صحّح الطلبات الأخرى في الملف وارفعه من جديد، أو اختر الأسماء الصحيحة في الأعلى.',
                ])}
              </p>
            ) : null}
          </div>
        ) : null}

        {result ? (
          <div className="rounded-lg border border-border-subtle bg-surface-card-muted/50 p-3 space-y-2">
            <p>
              {t(['Created', 'تم الإنشاء'])}: {result.imported ?? result.created ?? 0} ·{' '}
              {t(['Failed', 'فشل'])}: {result.failed ?? result.invalid ?? 0} ·{' '}
              {t(['Duplicates', 'مكررات'])}: {result.skippedDuplicates ?? result.duplicate ?? 0}
              {result.needsChoice ? (
                <>
                  {' · '}
                  {previewStatusLabel('needs_choice', lang)}: {result.needsChoice}
                </>
              ) : null}
            </p>
            {(result.errors?.length ?? 0) > 0 ? (
              <Button
                variant="subtle"
                size="sm"
                onClick={() =>
                  downloadText(
                    'oms-import-errors.csv',
                    errorsToCsv(result.errors as never),
                  )
                }
              >
                {t(['Download errors CSV', 'تنزيل أخطاء CSV'])}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
