import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { Alert, Button, PdfDocument } from '@ds5';

import { SettlementsApi } from '../../api/settlements';
import { useAuth } from '../../auth/AuthContext';
import { hasFinanceLevel } from '../../lib/finance-access';
import { samePdfLayout, SETTLEMENT_PDF_GROUPS, SETTLEMENT_PDF_SORTS, type SettlementPdfLayout } from '../../lib/pdf-layout';
import { PdfLayoutFields } from '../PdfLayoutFields';
import { useToast } from '../ToastProvider';

/**
 * P-007: the client copy with its choices above it. A choice changes this PDF at once; "Save for this client" makes it
 * the default of every PDF of that client, the ones the client downloads too.
 */
export function SettlementClientPdf({ id, isArabic }: { id: string; isArabic: boolean }) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const key = ['finance', 'settlements', id, 'pdf-layout'];
  // Never kept: the choice belongs to the client, so it can change from any of his settlements.
  const saved = useQuery({ queryKey: key, queryFn: () => SettlementsApi.pdfLayout(id), enabled: !!id, staleTime: 0, gcTime: 0 });
  const [chosen, setChosen] = useState<SettlementPdfLayout | null>(null);
  const save = useMutation({
    mutationFn: (layout: SettlementPdfLayout) => SettlementsApi.savePdfLayout(id, layout),
    onSuccess: (data) => {
      qc.setQueryData(key, data);
      toast.success(t(`Saved for ${data.company.name}.`, `تم الحفظ للعميل ${data.company.name}.`));
    },
    onError: () => toast.error(t('The choice could not be saved. Try again.', 'تعذّر حفظ الاختيار. حاول مرة أخرى.')),
  });

  if (saved.isLoading) return <p className="ed-pdf-state" role="status">{t('Loading…', 'جارٍ التحميل…')}</p>;
  const layout = chosen ?? saved.data?.layout;
  const lang = isArabic ? 'ar' : 'en';
  const isSaved = !!layout && !!saved.data && samePdfLayout(layout, saved.data.layout);

  return (
    <>
      {layout && saved.data ? (
        <div className="ed-pdf-options" data-testid="pdf-options">
          <PdfLayoutFields value={layout} onChange={setChosen} sorts={SETTLEMENT_PDF_SORTS} groups={SETTLEMENT_PDF_GROUPS} isArabic={isArabic} />
          {hasFinanceLevel(user?.role, 'write') ? (
            <div className="ed-pdf-save">
              <Button data-testid="pdf-save-default" disabled={isSaved || save.isPending} onClick={() => save.mutate(layout)}>
                {save.isPending ? t('Saving…', 'جارٍ الحفظ…') : t('Save for this client', 'حفظ لهذا العميل')}
              </Button>
              <span className="ed-help">
                {isSaved
                  ? t(`This is the saved choice for ${saved.data.company.name}.`, `هذا هو الاختيار المحفوظ للعميل ${saved.data.company.name}.`)
                  : t(`Only this PDF, unless you save it for ${saved.data.company.name}.`, `لهذا الملف فقط، ما لم تحفظه للعميل ${saved.data.company.name}.`)}
              </span>
            </div>
          ) : null}
        </div>
      ) : (
        <Alert>{t('The sorting choices could not be loaded. The PDF uses the saved choice.', 'تعذّر تحميل خيارات الترتيب. يستخدم الملف الاختيار المحفوظ.')}</Alert>
      )}
      <PdfDocument
        docKey={`${id}:${lang}:${layout ? `${layout.sort}:${layout.dir}:${layout.group}` : 'saved'}`}
        load={() => SettlementsApi.clientCopyPdf(id, lang, layout)}
        title={t('Client copy', 'نسخة العميل')}
        isArabic={isArabic}
        printTestId="settlement-print"
      />
    </>
  );
}
