import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { Card } from '@ds';
import { OmsApi, type OmsCarrierEvent } from '../../api/oms';
import { QK } from '../../constants/query-keys';
import {
  CARRIER_UPDATES_REASON_MIN,
  classificationLabel,
  classificationTone,
  eventOutcomeText,
} from '../../lib/carrier-events';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { useToast } from '../ToastProvider';
import { SectionCollapseToggle } from './SectionCollapseToggle';
import { isArabicUi } from '../../lib/ui-text';

type Props = { orderId: string; isArabic?: boolean };

/**
 * Milestone 6 (D-016, D-023): carrier events received for this order with their classification,
 * the "Stop carrier updates" switch (super_admin, wh_manager) and staff flags.
 */
export function OmsCarrierEventsPanel({ orderId, isArabic = isArabicUi() }: Props) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const qc = useQueryClient();
  const toast = useToast();
  const [switchOpen, setSwitchOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [step, setStep] = useState<'reason' | 'confirm'>('reason');
  // Owner 2026-12-12: the event list starts collapsed; the stop/flag warnings always stay visible.
  const [listOpen, setListOpen] = useState(false);

  const key = ['oms-carrier-events', orderId];
  const q = useQuery({ queryKey: key, queryFn: () => OmsApi.carrierEvents(orderId), enabled: !!orderId });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: [...QK.omsOrders, orderId] });
  };

  const switchMutation = useMutation({
    mutationFn: (enabled: boolean) => OmsApi.setCarrierUpdates(orderId, enabled, reason.trim()),
    onSuccess: (res) => {
      toast.success(
        res.enabled
          ? t('Carrier updates restarted. Events received while they were stopped are not replayed.', 'أُعيد تشغيل تحديثات شركة الشحن. لا يُعاد تطبيق الأحداث التي وصلت أثناء الإيقاف.')
          : t('Carrier updates stopped for this order.', 'أُوقفت تحديثات شركة الشحن لهذا الطلب.'),
      );
      setSwitchOpen(false);
      refresh();
    },
    onError: (e: Error) => {
      toast.error(e.message);
      setStep('reason');
    },
  });

  const reviewMutation = useMutation({
    mutationFn: (eventId: string) => OmsApi.reviewCarrierEvent(orderId, eventId),
    onSuccess: () => {
      toast.success(t('Marked as reviewed.', 'عُلّم كمراجَع.'));
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const data = q.data;
  const updates = data?.updates;
  const enabling = !!updates && !updates.enabled;
  const reasonOk = reason.trim().length >= CARRIER_UPDATES_REASON_MIN;

  const openSwitch = () => {
    setReason('');
    setStep('reason');
    setSwitchOpen(true);
  };

  return (
    <div data-testid="carrier-events-panel">
    <Card padding="none">
      <Card.Header>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Card.Title>{t('Carrier events', 'أحداث شركة الشحن')}</Card.Title>
            <SectionCollapseToggle
              open={listOpen}
              onToggle={() => setListOpen((v) => !v)}
              count={data?.events.length}
              isArabic={isArabic}
              controls="carrier-events-body"
              testId="carrier-events-toggle"
            />
          </div>
          {updates ? (
            <div className="flex items-center gap-2">
              <span
                data-testid="carrier-updates-state"
                className={`rounded border px-2 py-0.5 text-xs font-medium ${
                  updates.enabled ? 'border-status-success-border bg-status-success-bg text-status-success-fg' : 'border-status-error-border bg-status-error-bg text-status-error-fg'
                }`}
              >
                {updates.enabled ? t('Carrier updates: on', 'تحديثات شركة الشحن: تعمل') : t('Carrier updates: stopped', 'تحديثات شركة الشحن: متوقفة')}
              </span>
              {updates.canSwitch ? (
                <Button
                  type="button"
                  size="sm"
                  variant={updates.enabled ? 'danger' : 'secondary'}
                  disabled={enabling && !!updates.reenableBlockedReason}
                  onClick={openSwitch}
                  data-testid="carrier-updates-toggle"
                >
                  {updates.enabled ? t('Stop carrier updates', 'إيقاف تحديثات شركة الشحن') : t('Restart carrier updates', 'إعادة تشغيل التحديثات')}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </Card.Header>
      {listOpen || q.isError || (updates && !updates.enabled) || (data && data.openFlags > 0) ? (
      <Card.Body>
        {listOpen && q.isLoading ? <p className="text-sm text-text-muted">{t('Loading carrier events…', 'جارٍ تحميل أحداث شركة الشحن…')}</p> : null}
        {q.isError ? (
          <p role="alert" className="text-sm text-status-error-fg">
            {(q.error as Error).message}
          </p>
        ) : null}

        {updates && !updates.enabled ? (
          <div data-testid="carrier-updates-stopped" className="mb-3 rounded border border-status-error-border bg-status-error-bg p-3 text-sm text-status-error-fg">
            <p className="font-medium">
              {updates.automatic
                ? t('Carrier updates were stopped automatically.', 'أُوقفت تحديثات شركة الشحن تلقائياً.')
                : t(`Carrier updates were stopped by ${updates.disabledByName ?? 'staff'}.`, `أوقف ${updates.disabledByName ?? 'الموظف'} تحديثات شركة الشحن.`)}
            </p>
            {updates.reason ? <p>{updates.reason}</p> : null}
            <p>
              {t(
                'New carrier events are recorded below but do not change the order. Polling is stopped.',
                'تُسجل أحداث شركة الشحن الجديدة أدناه لكنها لا تغير الطلب. الاستعلام الدوري متوقف.',
              )}
            </p>
            {updates.reenableBlockedReason ? <p data-testid="carrier-updates-blocked">{updates.reenableBlockedReason}</p> : null}
          </div>
        ) : null}

        {data && data.openFlags > 0 ? (
          <div role="alert" data-testid="carrier-flags-banner" className="mb-3 rounded border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">
            {t(
              `${data.openFlags} carrier event(s) need a decision. Nothing was changed automatically.`,
              `${data.openFlags} من أحداث شركة الشحن تحتاج قراراً. لم يتغير شيء تلقائياً.`,
            )}
          </div>
        ) : null}

        {listOpen && data && data.events.length === 0 ? (
          <p className="text-sm text-text-muted">{t('No carrier events received yet.', 'لم تصل أحداث من شركة الشحن بعد.')}</p>
        ) : null}

        {listOpen && data && data.events.length > 0 ? (
          <ul id="carrier-events-body" className="divide-y divide-slate-100" data-testid="carrier-events-list">
            {data.events.map((e: OmsCarrierEvent) => (
              <li key={e.id} className="py-2 text-sm" data-testid="carrier-event-row" data-classification={e.classification ?? ''}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-text-muted">{new Date(e.at).toLocaleString(isArabic ? 'ar-SY' : 'en-GB')}</span>
                  <span className="font-medium">{e.carrierStatus}</span>
                  <span
                    data-testid="carrier-event-classification"
                    className={`rounded border px-1.5 py-0.5 text-xs ${classificationTone(e.classification)}`}
                    title={e.classificationText ?? undefined}
                  >
                    {classificationLabel(e.classification, isArabic)}
                  </span>
                  {e.needsReview && !e.reviewedAt ? (
                    <span data-testid="carrier-event-flag" className="rounded bg-amber-200 px-1.5 py-0.5 text-xs font-medium text-amber-900">
                      {t('Needs a decision', 'يحتاج قراراً')}
                    </span>
                  ) : null}
                  {e.reviewedAt ? <span className="text-xs text-text-muted">{t('Reviewed', 'تمت المراجعة')}</span> : null}
                </div>
                {e.description && e.description !== e.carrierStatus ? <p className="text-text-muted">{e.description}</p> : null}
                <p className="text-xs text-text-muted" data-testid="carrier-event-outcome">
                  {e.classificationText ? `${e.classificationText} ` : ''}
                  {eventOutcomeText(e, isArabic)}
                </p>
                {e.needsReview && !e.reviewedAt && updates?.canSwitch ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="mt-1"
                    loading={reviewMutation.isPending && reviewMutation.variables === e.id}
                    onClick={() => reviewMutation.mutate(e.id)}
                    data-testid="carrier-event-review"
                  >
                    {t('Mark as reviewed', 'تعليم كمراجَع')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </Card.Body>
      ) : null}

      <Modal
        open={switchOpen}
        onClose={() => !switchMutation.isPending && setSwitchOpen(false)}
        title={enabling ? t('Restart carrier updates?', 'إعادة تشغيل تحديثات شركة الشحن؟') : t('Stop carrier updates?', 'إيقاف تحديثات شركة الشحن؟')}
        footer={
          step === 'reason' ? (
            <>
              <Button
                type="button"
                variant={enabling ? 'primary' : 'danger'}
                disabled={!reasonOk}
                onClick={() => setStep('confirm')}
                data-testid="carrier-updates-continue"
              >
                {t('Continue', 'متابعة')}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setSwitchOpen(false)}>
                {t('Close', 'إغلاق')}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant={enabling ? 'primary' : 'danger'}
                loading={switchMutation.isPending}
                onClick={() => switchMutation.mutate(enabling)}
                data-testid="carrier-updates-confirm"
              >
                {enabling ? t('Yes, restart', 'نعم، أعد التشغيل') : t('Yes, stop updates', 'نعم، أوقف التحديثات')}
              </Button>
              <Button type="button" variant="secondary" disabled={switchMutation.isPending} onClick={() => setStep('reason')}>
                {t('Back', 'رجوع')}
              </Button>
            </>
          )
        }
      >
        <div className="space-y-3 text-sm" data-testid="carrier-updates-dialog">
          {step === 'reason' ? (
            <>
              <p>
                {enabling
                  ? t(
                      'Carrier webhooks and polling will change this order again. Events received while updates were stopped stay recorded and are not replayed.',
                      'ستعود أحداث شركة الشحن والاستعلام الدوري لتغيير هذا الطلب. تبقى الأحداث التي وصلت أثناء الإيقاف مسجلة ولا يُعاد تطبيقها.',
                    )
                  : t(
                      'Carrier webhooks and polling will no longer change this order. New events are still recorded and shown here.',
                      'لن تغير أحداث شركة الشحن والاستعلام الدوري هذا الطلب. تُسجل الأحداث الجديدة وتظهر هنا.',
                    )}
              </p>
              <label className="block">
                <span className="font-medium">{t('Reason (required)', 'السبب (إلزامي)')}</span>
                <textarea
                  className="mt-1 w-full rounded border border-slate-300 p-2"
                  rows={3}
                  maxLength={500}
                  value={reason}
                  onChange={(ev) => setReason(ev.target.value)}
                  data-testid="carrier-updates-reason"
                />
              </label>
              {!reasonOk && reason.length > 0 ? (
                <p className="text-status-error-fg">{t(`Write at least ${CARRIER_UPDATES_REASON_MIN} characters.`, `اكتب ${CARRIER_UPDATES_REASON_MIN} أحرف على الأقل.`)}</p>
              ) : null}
            </>
          ) : (
            <p className="font-medium">
              {enabling
                ? t('Are you sure? Carrier updates will change this order again.', 'هل أنت متأكد؟ ستعود تحديثات شركة الشحن لتغيير هذا الطلب.')
                : t('Are you sure? Carrier updates will stop for this order.', 'هل أنت متأكد؟ ستتوقف تحديثات شركة الشحن لهذا الطلب.')}
            </p>
          )}
        </div>
      </Modal>
    </Card>
    </div>
  );
}
