import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { ShippingProviderAdminView } from '../../api/shipping';
import { QK } from '../../constants/query-keys';
import { CARRIER_UPDATES_REASON_MIN } from '../../lib/carrier-events';
import { isArabicUi } from '../../lib/ui-text';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { useToast } from '../ToastProvider';

const REASON_MAX = 500;
type Text = readonly [en: string, ar: string];
type Texts = { state: Text; ask: Text; explain: Text; done: Text };

/**
 * An on/off setting on a carrier's card that needs a reason (3 to 500 characters) and is recorded in the audit log.
 * `testId` is the start of every test id inside it. `canMutate` false shows the state without the button.
 */
export function CarrierReasonSwitch({
  provider,
  testId,
  title,
  enabled,
  offBadge,
  whenOn,
  whenOff,
  canMutate,
  save,
  isArabic = isArabicUi(),
}: {
  provider: ShippingProviderAdminView;
  testId: string;
  title: Text;
  enabled: boolean;
  offBadge: Text;
  /** What is shown while it is on, and what switching it off asks and says. */
  whenOn: Texts;
  /** The same while it is off. */
  whenOff: Texts;
  canMutate: boolean;
  save: (body: { on: boolean; reason: string }) => Promise<unknown>;
  isArabic?: boolean;
}) {
  const t = ([en, ar]: Text) => (isArabic ? ar : en);
  const toast = useToast();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const reasonOk = reason.trim().length >= CARRIER_UPDATES_REASON_MIN;
  const texts = enabled ? whenOn : whenOff;

  useEffect(() => {
    if (open) setReason('');
  }, [open]);

  const mutation = useMutation({
    mutationFn: () => save({ on: !enabled, reason: reason.trim() }),
    onSuccess: () => {
      setOpen(false);
      toast.success(t(texts.done));
      void queryClient.invalidateQueries({ queryKey: QK.shipping.providers });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <div
      className={`mt-4 rounded-xl border p-4 ${
        enabled ? 'border-border bg-surface-card' : 'border-status-warning-border bg-status-warning-bg'
      }`}
      data-testid={`${testId}-switch`}
      data-provider-code={provider.code}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-text-muted">{t(title)}</p>
          <p className="mt-1 text-sm text-text-body">{t(texts.state)}</p>
        </div>
        <div className="flex items-center gap-2">
          {!enabled ? (
            <span
              className="inline-flex items-center rounded bg-status-warning-bg px-2 py-0.5 text-xs font-semibold text-status-warning-fg ring-1 ring-status-warning-border"
              data-testid={`${testId}-off-badge`}
            >
              {t(offBadge)}
            </span>
          ) : null}
          {canMutate ? (
            <Button
              type="button"
              variant={enabled ? 'danger' : 'secondary'}
              onClick={() => setOpen(true)}
              data-testid={`${testId}-toggle`}
            >
              {enabled ? t(['Switch off', 'إيقاف']) : t(['Switch on', 'تشغيل'])}
            </Button>
          ) : null}
        </div>
      </div>

      <Modal
        open={open}
        onClose={() => !mutation.isPending && setOpen(false)}
        title={t(texts.ask)}
        footer={
          <>
            <Button
              type="button"
              variant={enabled ? 'danger' : 'primary'}
              disabled={!reasonOk}
              loading={mutation.isPending}
              onClick={() => mutation.mutate()}
              data-testid={`${testId}-confirm`}
            >
              {enabled ? t(['Yes, switch off', 'نعم، أوقف']) : t(['Yes, switch on', 'نعم، شغّل'])}
            </Button>
            <Button type="button" variant="secondary" disabled={mutation.isPending} onClick={() => setOpen(false)}>
              {t(['Cancel', 'إلغاء'])}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm" data-testid={`${testId}-dialog`}>
          <p>
            {provider.name}: {t(texts.explain)}
          </p>
          <label className="block">
            <span className="font-medium">{t(['Reason (required)', 'السبب (إلزامي)'])}</span>
            <textarea
              className="mt-1 w-full rounded border border-border p-2"
              rows={3}
              maxLength={REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              data-testid={`${testId}-reason`}
            />
          </label>
          {!reasonOk && reason.length > 0 ? (
            <p className="text-status-danger-fg">
              {t([
                `Write at least ${CARRIER_UPDATES_REASON_MIN} characters.`,
                `اكتب ${CARRIER_UPDATES_REASON_MIN} أحرف على الأقل.`,
              ])}
            </p>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
