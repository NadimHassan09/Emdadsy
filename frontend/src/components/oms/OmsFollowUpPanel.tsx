import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { OmsApi, type OmsFollowUpFlag } from '../../api/oms';
import { Button } from '../Button';
import { useToast } from '../ToastProvider';
import { isArabicUi } from '../../lib/ui-text';

/**
 * M1-03 (D-128, D-135): the "needs follow-up" flag of an out-for-delivery order. It says how many
 * contact failures were counted, that the status was not changed, and lets staff who may add movement
 * entries mark it followed up (with an optional note). The order status never changes here.
 */
export function OmsFollowUpPanel({
  orderId,
  flag,
  canAct,
  onDone,
  isArabic = isArabicUi(),
}: {
  orderId: string;
  flag: OmsFollowUpFlag | null | undefined;
  canAct: boolean;
  onDone: () => void;
  isArabic?: boolean;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const mark = useMutation({
    mutationFn: () => OmsApi.markFollowedUp(orderId, note),
    onSuccess: () => {
      toast.success(t('Marked as followed up.', 'تم تسجيل المتابعة.'));
      setOpen(false);
      setNote('');
      onDone();
    },
    onError: (e: unknown) => {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg ?? t('Could not mark as followed up.', 'تعذّر تسجيل المتابعة.'));
    },
  });

  if (!flag) return null;
  const when = new Date(flag.flaggedAt).toLocaleString(isArabic ? 'ar' : 'en');
  return (
    <div
      className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm"
      data-testid="follow-up-panel"
    >
      <p className="font-medium">{t('Needs follow-up', 'يحتاج متابعة')}</p>
      <p>
        {isArabic
          ? `تم تسجيل ${flag.failureCount} محاولات تواصل فاشلة (الحد ${flag.threshold}) منذ ${when}. لم تتغيّر حالة الطلب.`
          : `${flag.failureCount} contact failures were recorded (threshold ${flag.threshold}), flagged ${when}. The order status was not changed.`}
      </p>
      {canAct && !open ? (
        <Button type="button" variant="secondary" data-testid="mark-followed-up" onClick={() => setOpen(true)}>
          {t('Mark followed up', 'تمت المتابعة')}
        </Button>
      ) : null}
      {canAct && open ? (
        <div className="space-y-2">
          <textarea
            className="w-full rounded border border-slate-300 p-2"
            rows={2}
            maxLength={500}
            data-testid="mark-followed-up-note"
            placeholder={t('Note (optional)', 'ملاحظة (اختياري)')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex gap-2">
            <Button
              type="button"
              data-testid="mark-followed-up-confirm"
              disabled={mark.isPending}
              onClick={() => mark.mutate()}
            >
              {t('Confirm', 'تأكيد')}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              {t('Cancel', 'إلغاء')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
