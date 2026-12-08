import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState, type ChangeEvent } from 'react';

import { Button } from '@ds5';

import { CompaniesApi } from '../../api/companies';
import { OutboundApi } from '../../api/outbound';
import { Combobox } from '../Combobox';
import { Modal } from '../Modal';
import { useToast } from '../ToastProvider';
import { useWmsTranslation } from '../../lib/ui-i18n';
import { QK } from '../../constants/query-keys';

type Props = {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
};

type ImportResult = Record<string, any>;

type ClientSummary = {
  created?: number;
  invalid?: number;
  duplicate?: number;
  createdOrderNumbers?: string[];
  errors?: Array<{ rowNumber: number; orderNumber: string | null; error: string; field?: string | null }>;
};

function errorsToCsv(
  errors: Array<{ rowNumber: number; externalReference?: string | null; orderNumber?: string | null; reason?: string; error?: string }>,
): string {
  const lines = ['row_number,external_reference,reason'];
  for (const e of errors) {
    const ref = (e.externalReference ?? e.orderNumber ?? '').replace(/"/g, '""');
    const reason = (e.reason ?? e.error ?? '').replace(/"/g, '""');
    lines.push(`${e.rowNumber},"${ref}","${reason}"`);
  }
  return `\uFEFF${lines.join('\n')}`;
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

export function OutboundOrdersImportModal({ open, onClose, onImported }: Props) {
  const toast = useToast();
  const { t } = useWmsTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [companyId, setCompanyId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<(ImportResult & ClientSummary) | null>(null);

  const companiesQuery = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
    enabled: open,
  });

  const companyOptions =
    companiesQuery.data?.map((c) => ({ value: c.id, label: c.name })) ?? [];

  const reset = () => {
    setCompanyId('');
    setFile(null);
    setResult(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const close = () => {
    if (importMut.isPending) return;
    reset();
    onClose();
  };

  const importMut = useMutation({
    mutationFn: (f: File) => OutboundApi.importOrders(f, companyId),
    onSuccess: (data) => {
      setResult(data);
      const imported = data.imported ?? data.created ?? 0;
      const failed = data.failed ?? data.invalid ?? 0;
      toast.success(
        t([
          `Imported ${imported} order(s). Failed: ${failed}.`,
          `تم استيراد ${imported} طلب/طلبات. فشل: ${failed}.`,
        ]),
      );
      onImported();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const next = e.target.files?.[0] ?? null;
    setFile(next);
    setResult(null);
  };

  const busy = importMut.isPending;

  return (
    <Modal
      open={open}
      onClose={close}
      title={t(['Import outbound orders', 'استيراد طلبات الصادر'])}
      widthClass="max-w-2xl"
      footer={
        <div className="ed-row" style={{ justifyContent: 'flex-end' }}>
          <Button onClick={close} disabled={busy}>
            {t(['Close', 'إغلاق'])}
          </Button>
          <Button
            variant="primary"
            icon="upload"
            disabled={!file || !companyId || busy}
            onClick={() => file && importMut.mutate(file)}
          >
            {t(['Import', 'استيراد'])}
          </Button>
        </div>
      }
    >
      <div className="ed-stack">
        <p className="ed-card-sub">
          {t([
            'Pick a client, download the client CSV/Excel template, then upload once. Same validation as the client portal (complete rows only).',
            'اختر عميلًا، نزّل قالب العميل CSV/Excel، ثم ارفع الملف مرة واحدة. نفس قواعد التحقق في بوابة العميل (صفوف مكتملة فقط).',
          ])}
        </p>

        <div className="min-w-0">
          <Combobox
            label={t(['Client company', 'شركة العميل'])}
            value={companyId}
            onChange={setCompanyId}
            options={companyOptions}
            placeholder={t(['Select company…', 'اختر الشركة…'])}
            disabled={busy}
            dropdownInFlow
          />
        </div>

        <div className="ed-row">
          <Button
            size="sm"
            icon="download"
            tone="info"
            disabled={!companyId || busy}
            onClick={() => {
              void OutboundApi.downloadImportTemplate().catch((err: Error) => toast.error(err.message));
            }}
          >
            {t(['Download client template', 'تنزيل قالب العميل'])}
          </Button>
        </div>

        <div>
          <input
            ref={inputRef}
            type="file"
            className="ed-input"
            accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={!companyId || busy}
            onChange={onFile}
          />
        </div>

        {result ? (
          <div className="ed-card ed-card-body ed-stack-sm">
            <p className="ed-cell-main">
              {t(['Created', 'تم الإنشاء'])}: {result.imported ?? result.created ?? 0} ·{' '}
              {t(['Failed', 'فشل'])}: {result.failed ?? result.invalid ?? 0} ·{' '}
              {t(['Duplicates', 'مكررات'])}: {result.skippedDuplicates ?? result.duplicate ?? 0}
            </p>
            {(result.errors?.length ?? 0) > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                icon="file-text"
                onClick={() =>
                  downloadText(
                    'outbound-import-errors.csv',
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
