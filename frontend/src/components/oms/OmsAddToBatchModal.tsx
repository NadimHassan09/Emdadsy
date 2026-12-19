import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { Button, Input } from '@ds5';
import { OmsApi } from '../../api/oms';
import { QK } from '../../constants/query-keys';
import { useToast } from '../ToastProvider';
import { Modal } from '../Modal';
import { tr } from '../../lib/ui-text';
import { omsBatchLabel } from '../../lib/oms-batch-groups';

const MAX_IDS_PER_OPERATION = 1000;

type Props = {
  open: boolean;
  selectedIds: string[];
  isArabic: boolean;
  onClose: () => void;
  /** Owner 2026-12-19: the user stays on the orders list. */
  onAdded: () => void;
};

export function OmsAddToBatchModal({ open, selectedIds, isArabic, onClose, onAdded }: Props) {
  const toast = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [batchId, setBatchId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!open) {
      setSearch('');
      setDebouncedSearch('');
      setBatchId(null);
    }
  }, [open]);

  const batchesQuery = useQuery({
    queryKey: [...QK.omsBatches, 'add-modal', debouncedSearch],
    queryFn: () => OmsApi.listBatches(debouncedSearch || undefined),
    enabled: open,
  });

  const batches = batchesQuery.data ?? [];

  async function confirm() {
    if (!batchId || !selectedIds.length || saving) return;
    if (selectedIds.length > MAX_IDS_PER_OPERATION) {
      toast.error(
        isArabic
          ? 'يمكن إضافة حتى 1000 طلب في المرة الواحدة.'
          : 'You can add up to 1000 orders at once.',
      );
      return;
    }
    setSaving(true);
    try {
      const added = await OmsApi.addBatchOrders(batchId, selectedIds);
      const batch = batches.find((b) => b.id === batchId);
      toast.success(
        isArabic
          ? `تمت إضافة ${added.total} طلب إلى ${batch ? omsBatchLabel(batch) : 'المجموعة'}.`
          : `Added ${added.total} orders to ${batch ? omsBatchLabel(batch) : 'the batch'}.`,
      );
      void qc.invalidateQueries({ queryKey: QK.omsBatches });
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      onClose();
      onAdded();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tr('Could not add orders to the batch.', 'تعذر إضافة الطلبات إلى الدفعة.'));
    } finally {
      setSaving(false);
    }
  }

  const overLimit = selectedIds.length > MAX_IDS_PER_OPERATION;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isArabic ? 'إضافة إلى مجموعة موجودة' : 'Add to existing batch'}
      widthClass="max-w-xl"
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{isArabic ? 'إلغاء' : 'Cancel'}</Button>
          <Button
            variant="primary"
            disabled={saving || overLimit || !batchId || selectedIds.length === 0}
            onClick={() => void confirm()}
          >
            {saving
              ? isArabic
                ? 'جارٍ الإضافة…'
                : 'Adding…'
              : isArabic
                ? 'إضافة إلى المجموعة'
                : 'Add to batch'}
          </Button>
        </div>
      }
    >
      <p className="mb-3 text-sm text-text-muted">
        {isArabic
          ? `اختر المجموعة التي ستُضاف إليها الطلبات المحددة (${selectedIds.length}).`
          : `Pick the batch for the ${selectedIds.length} selected ${selectedIds.length === 1 ? 'order' : 'orders'}.`}
      </p>
      {overLimit ? (
        <p className="ed-error mb-3" role="alert">
          {isArabic ? 'يمكن إضافة حتى 1000 طلب في المرة الواحدة.' : 'You can add up to 1000 orders at once.'}
        </p>
      ) : null}
      <Input
        icon="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={isArabic ? 'رقم المجموعة أو اسمها' : 'Batch ID or name'}
        aria-label={isArabic ? 'رقم المجموعة أو اسمها' : 'Batch ID or name'}
      />
      <div className="mt-3 max-h-72 overflow-y-auto rounded-lg border border-border-subtle">
        {batchesQuery.isLoading ? (
          <div className="px-3 py-4 text-sm text-text-muted">{isArabic ? 'جارٍ التحميل…' : 'Loading…'}</div>
        ) : batchesQuery.isError ? (
          <div className="px-3 py-4 text-sm text-status-error-fg">
            {batchesQuery.error instanceof Error
              ? batchesQuery.error.message
              : isArabic
                ? 'تعذر تحميل المجموعات.'
                : 'Could not load batches.'}
          </div>
        ) : batches.length === 0 ? (
          <div className="px-3 py-4 text-sm text-text-muted">
            {isArabic ? 'لا توجد مجموعات.' : 'No batches found.'}
          </div>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {batches.map((batch) => {
              const selected = batch.id === batchId;
              return (
                <li key={batch.id}>
                  <button
                    type="button"
                    onClick={() => setBatchId(batch.id)}
                    className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-start text-sm transition-colors ${
                      selected ? 'bg-emerald-50 dark:bg-emerald-950/30' : 'hover:bg-surface-hover'
                    }`}
                    aria-pressed={selected}
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold">{batch.batchNumber}</span>
                      <span className="block truncate text-xs text-text-muted">
                        {batch.name || (isArabic ? 'بدون اسم' : 'Unnamed')} ·{' '}
                        {new Date(batch.createdAt).toLocaleDateString()}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="text-xs text-text-muted">
                        {isArabic ? `${batch.orderCount} طلب` : `${batch.orderCount} orders`}
                      </span>
                      {selected ? (
                        <i className="fa-solid fa-circle-check text-status-success-fg" aria-hidden="true" />
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
