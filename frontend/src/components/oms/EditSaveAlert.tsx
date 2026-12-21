import { useState, type ReactElement, type ReactNode } from 'react';

import { carrierDisplayName } from '../../lib/timeline-actor';
import { tr } from '../../lib/ui-text';
import { ConfirmModal } from '../ConfirmModal';
import { TextField } from '../TextField';

export interface EditChange {
  label: string;
  from: string;
  to: string;
}

/**
 * D-151: the one question before an edited order is saved (OMS, inbound and outbound). It lists every
 * change, says that the carrier is not told, and takes an optional note for the order history.
 */
export function EditSaveAlert({
  open,
  changes,
  carrier,
  children,
  saving,
  onConfirm,
  onClose,
}: {
  open: boolean;
  changes: EditChange[];
  /** The carrier that already has the shipment, if any. */
  carrier?: { name: string | null } | null;
  children?: ReactNode;
  saving: boolean;
  onConfirm: (note: string) => void;
  onClose: () => void;
}): ReactElement {
  const [note, setNote] = useState('');
  const name = carrierDisplayName(carrier?.name);
  return (
    <ConfirmModal
      open={open}
      title={tr('Are you sure you want to save these changes?', 'هل أنت متأكد من حفظ هذه التغييرات؟')}
      confirmLabel={tr('Save changes', 'حفظ التغييرات')}
      cancelLabel={tr('Back', 'رجوع')}
      loading={saving}
      onConfirm={() => onConfirm(note.trim())}
      onClose={onClose}
    >
      <div className="space-y-4" data-testid="edit-save-alert">
        <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
          {changes.map((c, i) => (
            <li key={`${c.label}-${i}`} className="px-3 py-2" data-testid="edit-change">
              <div className="text-xs text-text-muted">{c.label}</div>
              <div className="break-words text-sm">
                <bdi className="text-text-muted line-through">{c.from}</bdi> <span aria-hidden="true">{tr('→', '←')}</span>{' '}
                <bdi className="font-semibold text-text-strong">{c.to}</bdi>
              </div>
            </li>
          ))}
        </ul>
        {children}
        {carrier ? (
          <div
            role="alert"
            data-testid="edit-carrier-tip"
            className="rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-sm text-status-warning-fg"
          >
            <p className="font-medium">
              {tr('This is saved in EMDAD only. The carrier is not told.', 'يُحفظ هذا في إمداد فقط، ولن تعلم به شركة الشحن.')}
            </p>
            <p className="mt-1">
              {name
                ? tr(`Tip: call ${name} and tell them about the changes.`, `نصيحة: اتصل بشركة ${name} وأخبرها بالتغييرات.`)
                : tr('Tip: call the carrier and tell them about the changes.', 'نصيحة: اتصل بشركة الشحن وأخبرها بالتغييرات.')}
            </p>
          </div>
        ) : null}
        <TextField
          label={tr('Note for the order history (optional)', 'ملاحظة لسجل الطلب (اختيارية)')}
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          disabled={saving}
        />
      </div>
    </ConfirmModal>
  );
}
