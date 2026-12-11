import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import {
  Alert,
  Button,
  DATA_TABLE_LABELS_AR,
  DATA_TABLE_LABELS_EN,
  DataTable,
  EmptyState,
  Icon,
  Page,
  PageHead,
  type DataColumn,
} from '@ds5';

import {
  ADJUSTMENT_REASON_PENDING,
  AdjustmentsApi,
  type StockAdjustmentLine,
} from '../api/adjustments';
import { AdjustmentSummaryCard } from '../components/adjustments/AdjustmentSummaryCard';
import { AddAdjustmentLineForm } from '../components/adjustments/AddAdjustmentLineForm';
import { ConfirmModal } from '../components/ConfirmModal';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import { useDefaultWarehouseId } from '../hooks/useDefaultWarehouse';

export function AdjustmentDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { warehouseId: wid } = useDefaultWarehouseId();
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);

  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);

  const detail = useQuery({
    queryKey: [...QK.adjustments, id],
    queryFn: () => AdjustmentsApi.get(id),
    enabled: !!id,
  });

  const adj = detail.data;

  const addLineMut = useMutation({
    mutationFn: (body: Parameters<typeof AdjustmentsApi.addLine>[1]) => AdjustmentsApi.addLine(id, body),
    onSuccess: () => {
      toast.success(t('Line added.', 'تمت إضافة البند.'));
      qc.invalidateQueries({ queryKey: QK.adjustments });
      qc.invalidateQueries({ queryKey: [...QK.adjustments, id] });
      qc.invalidateQueries({ queryKey: QK.inventoryStock });
      qc.invalidateQueries({ queryKey: QK.inventoryStockByProduct });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const approveMut = useMutation({
    mutationFn: () => AdjustmentsApi.approve(id),
    onSuccess: () => {
      toast.success(t('Adjustment confirmed; stock updated.', 'تم تأكيد التعديل وتحديث المخزون.'));
      qc.invalidateQueries({ queryKey: QK.adjustments });
      qc.invalidateQueries({ queryKey: [...QK.adjustments, id] });
      qc.invalidateQueries({ queryKey: QK.inventoryStock });
      qc.invalidateQueries({ queryKey: QK.inventoryStockByProduct });
      qc.invalidateQueries({ queryKey: QK.ledger });
      navigate('/inventory/adjustments');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cancelMut = useMutation({
    mutationFn: () => AdjustmentsApi.cancel(id),
    onSuccess: () => {
      toast.success(t('Draft deleted.', 'تم حذف المسودة.'));
      qc.invalidateQueries({ queryKey: QK.adjustments });
      qc.invalidateQueries({ queryKey: QK.inventoryStock });
      qc.invalidateQueries({ queryKey: QK.inventoryStockByProduct });
      qc.invalidateQueries({ queryKey: QK.ledger });
      setCancelConfirmOpen(false);
      navigate('/inventory/adjustments');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const lineCols: DataColumn<StockAdjustmentLine>[] = [
    { key: 'name', label: t('Product name', 'اسم المنتج'), render: (l) => <b>{l.product.name}</b> },
    { key: 'sku', label: t('SKU', 'SKU'), render: (l) => <span className="ed-mono">{l.product.sku}</span> },
    {
      key: 'barcode',
      label: t('Barcode', 'الباركود'),
      render: (l) =>
        !l.product.barcode?.trim() ? <span className="ed-cell-sub">—</span> : <span className="ed-mono">{l.product.barcode}</span>,
    },
    { key: 'lot', label: t('Lot id', 'معرف الدفعة'), render: (l) => <span className="ed-mono">{l.lot?.id ?? l.lotId ?? '—'}</span> },
    {
      key: 'before',
      label: t('Before', 'قبل'),
      align: 'right',
      render: (l) => Number(l.quantityBefore).toLocaleString(undefined, { maximumFractionDigits: 4 }),
    },
    {
      key: 'after',
      label: t('After', 'بعد'),
      align: 'right',
      render: (l) => <b>{Number(l.quantityAfter).toLocaleString(undefined, { maximumFractionDigits: 4 })}</b>,
    },
  ];

  if (!id) return null;
  if (!wid)
    return (
      <Page>
        <p className="ed-card-sub">Resolve warehouse configuration…</p>
      </Page>
    );
  if (detail.isLoading)
    return (
      <Page>
        <p className="ed-card-sub">Loading…</p>
      </Page>
    );
  if (detail.isError || !adj)
    return (
      <Page>
        <Alert tone="danger" title="Adjustment not found." />
      </Page>
    );

  const isDraft = adj.status === 'draft';

  return (
    <Page>
      <PageHead
        title={t('Stock adjustment', 'تعديل مخزون')}
        subtitle={<span className="ed-mono">{adj.id}</span>}
        actions={
          <>
            <Link to="/inventory/adjustments" className="ed-btn ed-btn-ghost">
              <Icon name="chevron-left" />
              {t('All adjustments', 'كل التعديلات')}
            </Link>
            {isDraft ? (
              <>
                <Button variant="danger" icon="trash" onClick={() => setCancelConfirmOpen(true)}>
                  {t('Delete draft', 'حذف المسودة')}
                </Button>
                <Button
                  variant="primary"
                  icon="check"
                  disabled={approveMut.isPending}
                  onClick={() => {
                    const r = adj.reason?.trim() ?? '';
                    if (!r || r === ADJUSTMENT_REASON_PENDING) {
                      toast.error(
                        t('Enter an adjustment reason before confirming.', 'أدخل سبب التعديل قبل التأكيد.'),
                      );
                      return;
                    }
                    approveMut.mutate();
                  }}
                >
                  {t('Confirm', 'تأكيد')}
                </Button>
              </>
            ) : null}
          </>
        }
      />

      <AdjustmentSummaryCard adjustment={adj} t={t} isArabic={isArabic} />

      <DataTable
        toolbar={<span className="ed-toolbar-label">{t('Lines', 'البنود')}</span>}
        columns={lineCols}
        rows={adj.lines ?? []}
        rowKey={(l) => l.id}
        empty={<EmptyState icon="clipboard-pen" title={t('No lines on this adjustment.', 'لا توجد بنود في هذا التعديل.')} />}
        labels={isArabic ? DATA_TABLE_LABELS_AR : DATA_TABLE_LABELS_EN}
      />

      {isDraft && (
        <AddAdjustmentLineForm
          scope={{ warehouseId: adj.warehouseId, companyId: adj.companyId }}
          loading={addLineMut.isPending}
          onAdd={(payload) => addLineMut.mutate(payload.body)}
        />
      )}

      <ConfirmModal
        open={cancelConfirmOpen}
        title={t('Delete this draft?', 'حذف هذه المسودة؟')}
        confirmLabel={t('Delete', 'حذف')}
        danger
        loading={cancelMut.isPending}
        onClose={() => !cancelMut.isPending && setCancelConfirmOpen(false)}
        onConfirm={() => cancelMut.mutate()}
      >
        <p className="text-sm">
          {t(
            'This removes the draft and its lines. This cannot be undone.',
            'سيؤدي هذا إلى حذف المسودة وبنودها. لا يمكن التراجع عن ذلك.',
          )}
        </p>
      </ConfirmModal>
    </Page>
  );
}
