import { Button, Icon } from '@ds5';
import { omsBatchLabel, type OmsOrderBatch } from '../../lib/oms-batch-groups';
import { Modal } from '../Modal';

/** Owner 2026-12-19: an order can be in several batches, so some actions ask which batch is meant. */
export function OmsPickBatchModal({
  title,
  text,
  options,
  isArabic,
  onPick,
  onClose,
}: {
  title: string;
  text: string;
  options: Array<{ batch: OmsOrderBatch; count: number }>;
  isArabic: boolean;
  onPick: (batchId: string) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <div className="flex justify-end">
          <Button onClick={onClose}>{isArabic ? 'إلغاء' : 'Cancel'}</Button>
        </div>
      }
    >
      <p className="mb-3 text-sm text-text-muted">{text}</p>
      <div data-testid="pick-batch">
        {options.map(({ batch, count }) => (
          <button key={batch.id} type="button" className="ed-menu-item" onClick={() => onPick(batch.id)}>
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <Icon name="layers" />
              <bdi className="truncate">{omsBatchLabel(batch)}</bdi>
            </span>
            <span className="ed-muted shrink-0 text-xs">
              {isArabic ? `${count} من الطلبات المحددة` : `${count} of the selected orders`}
            </span>
          </button>
        ))}
      </div>
    </Modal>
  );
}
