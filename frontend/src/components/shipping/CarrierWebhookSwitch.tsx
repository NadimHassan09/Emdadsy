import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { ShippingApi, type ShippingProviderAdminView } from '../../api/shipping';
import { QK } from '../../constants/query-keys';
import { CARRIER_UPDATES_REASON_MIN } from '../../lib/carrier-events';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { useToast } from '../ToastProvider';
import { isArabicUi } from '../../lib/ui-text';

const REASON_MAX = 500;

/**
 * M1-01b (FIN-0220, D-023): the per-carrier "Webhook updates" switch on the Carriers page.
 * While it is off the carrier's webhooks are stored and shown in the movement log but never applied
 * to an order, and turning it back on does not replay them. A reason (3 to 500 characters) is required
 * and the change is audited. Only super_admin and wh_manager may change it (the page passes `canMutate`).
 */
export function CarrierWebhookSwitch({
  provider,
  canMutate,
  isArabic = isArabicUi(),
}: {
  provider: ShippingProviderAdminView;
  canMutate: boolean;
  isArabic?: boolean;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const toast = useToast();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');

  const enabled = provider.webhooksEnabled !== false;
  const reasonOk = reason.trim().length >= CARRIER_UPDATES_REASON_MIN;

  useEffect(() => {
    if (open) setReason('');
  }, [open]);

  const mutation = useMutation({
    mutationFn: () =>
      ShippingApi.setProviderWebhooks(provider.code, { enabled: !enabled, reason: reason.trim() }),
    onSuccess: () => {
      setOpen(false);
      toast.success(
        enabled
          ? t('Webhook updates switched off for this carrier.', 'تم إيقاف تحديثات الويب هوك لهذه الشركة.')
          : t('Webhook updates switched on for this carrier.', 'تم تشغيل تحديثات الويب هوك لهذه الشركة.'),
      );
      void queryClient.invalidateQueries({ queryKey: QK.shipping.providers });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <div
      className={`mt-4 rounded-xl border p-4 ${
        enabled ? 'border-border bg-surface-card' : 'border-status-warning-border bg-status-warning-bg'
      }`}
      data-testid="carrier-webhook-switch"
      data-provider-code={provider.code}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-text-muted">
            {t('Webhook updates', 'تحديثات الويب هوك')}
          </p>
          <p className="mt-1 text-sm text-text-body">
            {enabled
              ? t(
                  'On. This carrier\u2019s webhooks update the orders.',
                  'مفعّلة. تحديثات الويب هوك من هذه الشركة تغيّر الطلبات.',
                )
              : t(
                  'Off. Webhooks are stored and shown in the movement log, but never change an order.',
                  'متوقفة. تُخزَّن التحديثات وتظهر في حركة الشحنة، ولا تغيّر أي طلب.',
                )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!enabled ? (
            <span
              className="inline-flex items-center rounded bg-status-warning-bg px-2 py-0.5 text-xs font-semibold text-status-warning-fg ring-1 ring-status-warning-border"
              data-testid="carrier-webhook-off-badge"
            >
              {t('Webhooks off', 'الويب هوك متوقف')}
            </span>
          ) : null}
          {canMutate ? (
            <Button
              type="button"
              variant={enabled ? 'danger' : 'secondary'}
              onClick={() => setOpen(true)}
              data-testid="carrier-webhook-toggle"
            >
              {enabled ? t('Switch off', 'إيقاف') : t('Switch on', 'تشغيل')}
            </Button>
          ) : null}
        </div>
      </div>

      <Modal
        open={open}
        onClose={() => !mutation.isPending && setOpen(false)}
        title={
          enabled
            ? t('Switch off webhook updates?', 'إيقاف تحديثات الويب هوك؟')
            : t('Switch on webhook updates?', 'تشغيل تحديثات الويب هوك؟')
        }
        footer={
          <>
            <Button
              type="button"
              variant={enabled ? 'danger' : 'primary'}
              disabled={!reasonOk}
              loading={mutation.isPending}
              onClick={() => mutation.mutate()}
              data-testid="carrier-webhook-confirm"
            >
              {enabled ? t('Yes, switch off', 'نعم، أوقف') : t('Yes, switch on', 'نعم، شغّل')}
            </Button>
            <Button type="button" variant="secondary" disabled={mutation.isPending} onClick={() => setOpen(false)}>
              {t('Cancel', 'إلغاء')}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm" data-testid="carrier-webhook-dialog">
          <p>
            {enabled
              ? t(
                  `${provider.name}: new webhooks will be stored and shown in the movement log, but will not change any order. The change is recorded in the audit log.`,
                  `${provider.name}: ستُخزَّن التحديثات الجديدة وتظهر في حركة الشحنة دون تغيير أي طلب. يُسجَّل التغيير في سجل التدقيق.`,
                )
              : t(
                  `${provider.name}: webhooks will change orders again. Updates received while it was off stay recorded and are not replayed.`,
                  `${provider.name}: ستعود التحديثات لتغيير الطلبات. تبقى التحديثات التي وصلت أثناء الإيقاف مسجّلة ولا يُعاد تطبيقها.`,
                )}
          </p>
          <label className="block">
            <span className="font-medium">{t('Reason (required)', 'السبب (إلزامي)')}</span>
            <textarea
              className="mt-1 w-full rounded border border-border p-2"
              rows={3}
              maxLength={REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              data-testid="carrier-webhook-reason"
            />
          </label>
          {!reasonOk && reason.length > 0 ? (
            <p className="text-status-danger-fg">
              {t(
                `Write at least ${CARRIER_UPDATES_REASON_MIN} characters.`,
                `اكتب ${CARRIER_UPDATES_REASON_MIN} أحرف على الأقل.`,
              )}
            </p>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
