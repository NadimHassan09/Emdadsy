import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { Button, Field, Input } from '@ds5';
import { OmsApi } from '../../api/oms';
import { QK } from '../../constants/query-keys';
import { omsBatchLabel } from '../../lib/oms-batch-groups';
import { useToast } from '../ToastProvider';
import { Modal } from '../Modal';

type Props = {
  open: boolean;
  selectedIds: string[];
  isArabic: boolean;
  onClose: () => void;
  /** Owner 2026-12-19: the user stays on the orders list, where each order shows its batches. */
  onCreated: () => void;
};

export function OmsCreateBatchModal({ open, selectedIds, isArabic, onClose, onCreated }: Props) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const toast = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setName('');
  }, [open]);

  async function create() {
    if (!selectedIds.length || saving) return;
    setSaving(true);
    try {
      const batch = await OmsApi.createBatch(selectedIds, name.trim());
      toast.success(
        t(
          `${omsBatchLabel(batch)} created with ${selectedIds.length} orders.`,
          `تم إنشاء ${omsBatchLabel(batch)} وفيها ${selectedIds.length} طلب.`,
        ),
      );
      void qc.invalidateQueries({ queryKey: QK.omsBatches });
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      onClose();
      onCreated();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Could not create the batch.', 'تعذر إنشاء المجموعة.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Create batch', 'إنشاء مجموعة')}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{t('Cancel', 'إلغاء')}</Button>
          <Button variant="primary" disabled={saving || selectedIds.length === 0} onClick={() => void create()}>
            {saving ? t('Creating…', 'جارٍ الإنشاء…') : t('Create batch', 'إنشاء المجموعة')}
          </Button>
        </div>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <p className="mb-3 text-sm text-text-muted">
          {t(
            `${selectedIds.length} selected orders will be grouped together. Each order keeps its own status and its other batches.`,
            `سيتم تجميع ${selectedIds.length} طلب محدد معاً. يحتفظ كل طلب بحالته وبمجموعاته الأخرى.`,
          )}
        </p>
        <Field
          label={t('Batch name (optional)', 'اسم المجموعة (اختياري)')}
          htmlFor="oms-batch-name"
          help={t(
            'The batch also gets an ID automatically. You can search by either.',
            'تحصل المجموعة أيضاً على رقم تلقائي، ويمكنك البحث بأي منهما.',
          )}
        >
          <Input
            id="oms-batch-name"
            autoFocus
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('Example: Morning shift', 'مثال: وردية الصباح')}
          />
        </Field>
      </form>
    </Modal>
  );
}
