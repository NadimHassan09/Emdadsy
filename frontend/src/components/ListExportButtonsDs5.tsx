import { useState } from 'react';

import { Button, ButtonGroup } from '@ds5';

import type { ExportFormat } from '../lib/download-export';
import { useToast } from './ToastProvider';
import { isArabicUi } from '../lib/ui-text';

type Props = {
  /** Runs the download for the chosen format; reject with an Error to show a toast. */
  onExport: (format: ExportFormat) => Promise<void>;
  isArabic?: boolean;
  disabled?: boolean;
  /** Show the CSV button next to Excel (default true). */
  showCsv?: boolean;
};

/** v5 version of ListExportButtons: tinted export buttons with icons (same labels, same behaviour). */
export function ListExportButtonsDs5({ onExport, isArabic = isArabicUi(), disabled, showCsv = true }: Props) {
  const toast = useToast();
  const [busy, setBusy] = useState<ExportFormat | null>(null);

  const run = (format: ExportFormat) => {
    setBusy(format);
    onExport(format)
      .then(() => toast.success(isArabic ? 'تم تحميل التصدير بنجاح.' : 'Export downloaded successfully.'))
      .catch((err: unknown) =>
        toast.error(err instanceof Error ? err.message : isArabic ? 'فشل التصدير.' : 'Export failed.'),
      )
      .finally(() => setBusy(null));
  };

  const label = (format: ExportFormat) => {
    if (busy === format) return isArabic ? 'جاري التصدير…' : 'Exporting…';
    if (format === 'xlsx') return isArabic ? 'تصدير إكسل' : 'Export Excel';
    return isArabic ? 'تصدير CSV' : 'Export CSV';
  };

  return (
    <ButtonGroup label={isArabic ? 'تصدير' : 'Export'}>
      <Button icon="download" tone="success" disabled={disabled || busy !== null} onClick={() => run('xlsx')}>
        {label('xlsx')}
      </Button>
      {showCsv ? (
        <Button icon="file-text" tone="neutral" disabled={disabled || busy !== null} onClick={() => run('csv')}>
          {label('csv')}
        </Button>
      ) : null}
    </ButtonGroup>
  );
}
