import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';

import { OmsReturnsApi, type OmsReturn } from '../api/oms';
import { Alert, Badge, Button, Card, Modal, Skeleton } from '@ds';
import { Icon, Page, PageHead, StatusPill } from '@ds5';
import { useToast } from '../components/ToastProvider';
import { useResolvedLocations } from '../hooks/useResolvedLocations';
import { useAuth } from '../auth/AuthContext';
import { getReturnStatusDisplay, RETURN_STATUS_TONE } from '../lib/oms-return-status';
import {
  inboundAdminPlanIsComplete,
  isAdminExecutionMode,
  normalizeExecutionMode,
} from '../lib/execution-plan';
import { tr } from '../lib/ui-text';

function fmtQty(s: string | number): string {
  const n = Number(s);
  if (Number.isFinite(n)) return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
  return String(s);
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function DetailRow({
  label,
  value,
  className,
  preWrap,
}: {
  label: string;
  value?: ReactNode;
  className?: string;
  preWrap?: boolean;
}) {
  return (
    <div className={className}>
      <dt className="text-xs font-medium text-text-muted">{label}</dt>
      <dd
        className={`mt-0.5 text-sm text-text-strong ${preWrap ? 'whitespace-pre-wrap' : ''}`}
      >
        {value ?? '—'}
      </dd>
    </div>
  );
}

function locationLabel(
  id: string,
  locationById: Map<string, { fullPath?: string | null; barcode?: string | null }>,
): string {
  const loc = locationById.get(id);
  if (!loc) return id;
  return loc.fullPath?.trim() || id;
}

function productImageSrc(imagePath?: string | null): string | null {
  if (!imagePath?.trim()) return null;
  return `/api/client/media/${imagePath.replace(/^\/+/, '')}`;
}

function useIsArabic(): boolean {
  return (
    typeof document !== 'undefined' &&
    (document.documentElement.lang === 'ar' || document.documentElement.dir === 'rtl')
  );
}

function AdminOmsReturnSummary({ omsReturn }: { omsReturn: OmsReturn }) {
  const isArabic = useIsArabic();
  const toast = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const canRollback =
    user?.role === 'super_admin' || user?.role === 'wh_manager' || user?.role === 'wh_operator';
  const [rollbackTarget, setRollbackTarget] = useState<'out_for_delivery' | 'ready_to_ship' | null>(null);
  const mode = normalizeExecutionMode(omsReturn.executionMode);
  const isAdminMode = isAdminExecutionMode(omsReturn.executionMode);
  const isWaitingApproval = omsReturn.status === 'requested';
  const isPlannable = isWaitingApproval;
  const plan = omsReturn.executionPlan;

  const planReady = useMemo(
    () =>
      inboundAdminPlanIsComplete(
        plan,
        omsReturn.lines.map((l) => ({
          id: l.id,
          productId: l.productId,
          expectedQuantity: l.quantity,
        })),
      ),
    [omsReturn.lines, plan],
  );

  const locationIds = useMemo(() => {
    const ids: string[] = [];
    if (plan?.receivingDockId) ids.push(plan.receivingDockId);
    for (const line of plan?.lines ?? []) {
      for (const split of line.putaway ?? []) {
        if (split.locationId) ids.push(split.locationId);
      }
    }
    return ids;
  }, [plan]);

  const { locationById } = useResolvedLocations(locationIds);

  const adminStageAction = omsReturn.nextAdminAction ?? null;

  const confirmReturnMut = useMutation({
    mutationFn: () => OmsReturnsApi.confirmReturn(omsReturn.id),
    onSuccess: () => {
      toast.success(
        isArabic
          ? 'تم تأكيد واستلام الإرجاع بنجاح في قسم المرتجعات.'
          : 'Return confirmed and restocked successfully in Returns location.',
      );
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
      void qc.invalidateQueries({ queryKey: ['oms-return', omsReturn.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const stageMut = useMutation({
    mutationFn: async () => {
      if (adminStageAction === 'approve') {
        return OmsReturnsApi.approve(omsReturn.id, plan?.warehouseId);
      }
      if (adminStageAction === 'complete_receiving') {
        return OmsReturnsApi.completeReceiving(omsReturn.id);
      }
      if (adminStageAction === 'complete_putaway') {
        return OmsReturnsApi.completePutaway(omsReturn.id);
      }
      throw new Error(tr('No stage action available.', 'لا يوجد إجراء مرحلة متاح.'));
    },
    onSuccess: () => {
      const messages = {
        approve: isArabic ? 'تمت الموافقة على المرتجع. بانتظار الاستلام.' : 'Return approved. Waiting for receiving.',
        complete_receiving: isArabic ? 'تم تأكيد الاستلام في المستودع.' : 'Receiving marked complete.',
        complete_putaway: isArabic ? 'تم تخزين المرتجع في منطقة المرتجعات بنجاح.' : 'Putaway marked complete.',
      } as const;
      if (adminStageAction) toast.success(messages[adminStageAction]);
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
      void qc.invalidateQueries({ queryKey: ['oms-return', omsReturn.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const rejectMut = useMutation({
    mutationFn: () => OmsReturnsApi.reject(omsReturn.id),
    onSuccess: () => {
      toast.success(isArabic ? 'تم رفض المرتجع.' : 'Return rejected.');
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
      void qc.invalidateQueries({ queryKey: ['oms-return', omsReturn.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const rollbackMut = useMutation({
    mutationFn: (targetStatus: 'out_for_delivery' | 'ready_to_ship') =>
      OmsReturnsApi.rollbackReturn(omsReturn.id, { targetStatus }),
    onSuccess: (res) => {
      setRollbackTarget(null);
      toast.success(
        isArabic
          ? (res.message || 'تم التراجع عن استلام المرتجع وعكس المخزون بنجاح.')
          : (res.message || 'Return rolled back and stock reversed successfully.'),
      );
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
      void qc.invalidateQueries({ queryKey: ['oms-return', omsReturn.id] });
      void qc.invalidateQueries({ queryKey: ['oms-orders'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const stageCtaLabel =
    adminStageAction === 'approve'
      ? tr('Approve', 'موافقة')
      : adminStageAction === 'complete_receiving'
        ? tr('Mark Receiving as Complete', 'تعليم الاستلام كمكتمل')
        : adminStageAction === 'complete_putaway'
          ? tr('Mark Putaway as Complete', 'تعليم التخزين كمكتمل')
          : null;

  const statusDisplayLabel =
    isWaitingApproval
      ? planReady
        ? tr('Waiting for Approval', 'بانتظار الموافقة')
        : tr('Plan incomplete', 'الخطة غير مكتملة')
      : adminStageAction === 'complete_receiving'
        ? tr('Waiting for Receiving', 'بانتظار الاستلام')
        : adminStageAction === 'complete_putaway'
          ? tr('Waiting for Putaway', 'بانتظار التخزين')
          : null;

  const whByProduct = useMemo(() => {
    const map = new Map<string, { received: string; expected: string; posted: string }>();
    for (const l of omsReturn.warehouseReturn?.lines ?? []) {
      map.set(l.productId, {
        received: l.receivedQuantity,
        expected: l.expectedQuantity,
        posted: l.postedQuantity,
      });
    }
    return map;
  }, [omsReturn.warehouseReturn?.lines]);

  return (
    <Page>
      <Link to="/oms/returns" className="ed-back">
        <Icon name="chevron-left" />{tr('All OMS returns', 'جميع مرتجعات OMS')}</Link>

      {omsReturn.notes?.includes(tr('Rollback executed', 'تم تنفيذ التراجع')) && (
        <Alert
          variant="warning"
          title={isArabic ? 'تم التراجع عن المرتجع وعكس المخزون' : 'Return Rolled Back'}
        >
          {omsReturn.notes}
        </Alert>
      )}

      <PageHead
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{omsReturn.returnNumber || omsReturn.id}</span>
            <Badge tone={RETURN_STATUS_TONE[omsReturn.status] || 'neutral'} size="sm" dot>
              {getReturnStatusDisplay(omsReturn.status, isArabic)}
            </Badge>
            {statusDisplayLabel ? <StatusPill tone="warning">{statusDisplayLabel}</StatusPill> : null}
          </span>
        }
        subtitle={
          isAdminMode
            ? tr('Complete the plan, then approve, receive, and put away each stage separately.', 'أكمل الخطة ثم وافق واستلم وخزّن كل مرحلة على حدة.')
            : tr('Review the return and warehouse plan.', 'راجع المرتجع وخطة المستودع.')
        }
        actions={
          <div className="flex flex-wrap justify-end gap-2">
          {isPlannable ? (
            <Link
              to={`/oms/returns/${omsReturn.id}/edit`}
              className="ed-btn"
            >
              {planReady
                ? isArabic ? 'تعديل الخطة' : 'Edit plan'
                : isArabic ? 'تخصيص الخطة' : 'Customize plan'}
            </Link>
          ) : null}
          {isWaitingApproval ? (
            <Button
              type="button"
              variant="secondary"
              size="md"
              loading={rejectMut.isPending}
              onClick={() => rejectMut.mutate()}
            >
              {isArabic ? 'رفض' : 'Reject'}
            </Button>
          ) : null}
          {isWaitingApproval ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              loading={confirmReturnMut.isPending}
              onClick={() => confirmReturnMut.mutate()}
            >
              <Icon name="check" />
              {isArabic ? 'تأكيد واستلام المرتجع' : 'Confirm & Restock Return'}
            </Button>
          ) : null}
          {stageCtaLabel && !isWaitingApproval ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              loading={stageMut.isPending}
              onClick={() => stageMut.mutate()}
            >
              {stageCtaLabel}
            </Button>
          ) : null}
          {omsReturn.status === 'completed' && canRollback ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => setRollbackTarget('out_for_delivery')}
              >
                <Icon name="truck" />
                {isArabic ? 'إعادة الإرسال مع الناقل الأصلي' : 'Rollback to Out for Delivery'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => setRollbackTarget('ready_to_ship')}
              >
                <Icon name="rotate-ccw" />
                {isArabic ? 'إعادة لتجهيز الشحن' : 'Rollback to Ready to Ship'}
              </Button>
            </>
          ) : null}
          </div>
        }
      />

      {isPlannable && !planReady ? (
        <Alert variant="info" title={isArabic ? 'خطة المستودع الافتراضية' : 'Default Warehouse Plan'}>
          {isArabic
            ? 'سيتم استلام وتخزين المرتجع تلقائياً في قسم Returns عبر رصيف الاستلام الافتراضي عند الضغط على "تأكيد واستلام المرتجع".'
            : 'Return will be automatically received and restocked into the Returns location via the default receiving dock upon confirmation.'}
        </Alert>
      ) : null}

      <Card padding="none">
        <Card.Header>
          <Card.Title>{tr('Return details', 'تفاصيل المرتجع')}</Card.Title>
        </Card.Header>
        <Card.Body>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            <DetailRow label={tr('Return #', 'رقم المرتجع')} value={omsReturn.returnNumber || omsReturn.id} />
            <DetailRow
              label={isArabic ? 'الحالة' : 'Status'}
              value={
                <Badge tone={RETURN_STATUS_TONE[omsReturn.status] || 'neutral'} size="xs" dot>
                  {getReturnStatusDisplay(omsReturn.status, isArabic)}
                </Badge>
              }
            />
            <DetailRow
              label={tr('OMS order', 'طلب OMS')}
              value={
                omsReturn.omsOrder ? (
                  <Link
                    to={`/orders/oms/${omsReturn.omsOrderId}`}
                    className="font-medium text-brand-700 hover:underline"
                  >
                    {omsReturn.omsOrder.orderNumber}
                  </Link>
                ) : (
                  '—'
                )
              }
            />
            <DetailRow label={tr('Client', 'العميل')} value={omsReturn.company?.name ?? '—'} />
            <DetailRow label={tr('Execution', 'التنفيذ')} value={mode === 'admin' ? tr('Admin', 'المسؤول') : tr('Workers', 'العمال')} />
            <DetailRow label={tr('Created', 'تاريخ الإنشاء')} value={formatDateTime(omsReturn.createdAt)} />
            {omsReturn.approvedAt ? (
              <DetailRow label={tr('Approved', 'تاريخ الموافقة')} value={formatDateTime(omsReturn.approvedAt)} />
            ) : null}
            {omsReturn.completedAt ? (
              <DetailRow label={tr('Completed', 'تاريخ الاكتمال')} value={formatDateTime(omsReturn.completedAt)} />
            ) : null}
            {omsReturn.warehouseReturn ? (
              <DetailRow
                label={tr('Warehouse return', 'مرتجع المستودع')}
                value={
                  <Link
                    to={`/returns/${omsReturn.warehouseReturn.id}`}
                    className="font-medium text-brand-700 hover:underline"
                  >
                    {omsReturn.warehouseReturn.orderNumber}
                  </Link>
                }
              />
            ) : null}
            <DetailRow
              label={tr('Reason', 'السبب')}
              value={omsReturn.reason?.trim() || '—'}
              className="sm:col-span-2"
              preWrap
            />
            <DetailRow
              label={tr('Notes', 'ملاحظات')}
              value={omsReturn.notes?.trim() || '—'}
              className="sm:col-span-2"
              preWrap
            />
          </dl>
        </Card.Body>
      </Card>

      {plan ? (
        <Card padding="none">
          <Card.Header>
            <Card.Title>{tr('Warehouse plan', 'خطة المستودع')}</Card.Title>
          </Card.Header>
          <Card.Body>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
              <DetailRow
                label={tr('Receiving area', 'منطقة الاستلام')}
                value={
                  plan.receivingDockId
                    ? locationLabel(plan.receivingDockId, locationById)
                    : '—'
                }
              />
              <DetailRow
                label={tr('Plan updated', 'تحديث الخطة')}
                value={plan.planUpdatedAt ? formatDateTime(plan.planUpdatedAt) : '—'}
              />
            </dl>
            <div className="mt-4 space-y-3">
              {(plan.lines ?? []).map((line) => (
                <div key={line.productId} className="text-sm">
                  <div className="font-medium text-text-strong">
                    {omsReturn.lines.find((l) => l.productId === line.productId)?.product
                      ?.sku ?? line.productId}{' '}{tr('· qty ', '· الكمية ')}{fmtQty(line.expectedQty)}
                  </div>
                  <ul className="mt-1 list-inside list-disc text-text-muted">
                    {(line.putaway ?? []).map((p) => (
                      <li key={`${p.locationId}-${p.qty}`}>
                        {locationLabel(p.locationId, locationById)} — {fmtQty(p.qty)}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </Card.Body>
        </Card>
      ) : null}

      <Card padding="none" className="overflow-hidden">
        <Card.Header>
          <Card.Title>{tr('Line items', 'بنود المرتجع')}</Card.Title>
          <span className="text-xs font-medium text-text-muted">
            {omsReturn.lines.length} {omsReturn.lines.length === 1 ? tr('item', 'عنصر') : tr('items', 'عناصر')}
          </span>
        </Card.Header>
        <div className="overflow-x-auto">
          <table className="ed-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{tr('Image', 'الصورة')}</th>
                <th>{tr('Product', 'المنتج')}</th>
                <th>{tr('SKU', 'رمز SKU')}</th>
                <th className="ed-right ed-num">{tr('Return qty', 'كمية المرتجع')}</th>
                <th className="ed-right ed-num">{tr('Received', 'المستلم')}</th>
                <th className="ed-right ed-num">{tr('Put away', 'المخزَّن')}</th>
              </tr>
            </thead>
            <tbody>
              {omsReturn.lines.map((line) => {
                const imageSrc = productImageSrc(line.product?.imagePath);
                const wh = whByProduct.get(line.productId);
                return (
                  <tr key={line.id}>
                    <td className="text-text-muted">{line.lineNumber}</td>
                    <td>
                      {imageSrc ? (
                        <img
                          src={imageSrc}
                          alt=""
                          className="h-10 w-10 rounded-lg border border-border object-cover"
                        />
                      ) : (
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-border-subtle bg-surface-sunken text-text-faint">
                          <i className="fa-solid fa-box text-xs" aria-hidden="true" />
                        </div>
                      )}
                    </td>
                    <td>
                      {line.product?.name ?? '—'}
                    </td>
                    <td className="font-mono text-text-muted">
                      {line.product?.sku ?? '—'}
                    </td>
                    <td className="ed-right ed-num font-mono">{fmtQty(line.quantity)}</td>
                    <td className="ed-right ed-num font-mono">
                      {wh ? fmtQty(wh.received) : '—'}
                    </td>
                    <td className="ed-right ed-num font-mono">
                      {wh ? fmtQty(wh.posted) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {isAdminMode ? (
        <p className="text-xs text-text-muted">{tr('Approve starts receiving only. Mark receiving complete, then mark putaway complete — each stage separately. Putaway restocks inventory to the planned locations.', 'الموافقة تبدأ الاستلام فقط. علّم الاستلام كمكتمل ثم التخزين كمكتمل — كل مرحلة على حدة. التخزين يعيد المخزون إلى المواقع المخططة.')}</p>
      ) : null}

      <Modal
        open={Boolean(rollbackTarget)}
        onClose={() => setRollbackTarget(null)}
        title={
          rollbackTarget === 'out_for_delivery'
            ? isArabic
              ? 'إعادة الإرسال مع الناقل الأصلي (خارج للتسليم)'
              : 'Rollback to Out for Delivery (Reship with original carrier)'
            : isArabic
            ? 'إعادة الطلب لتجهيز الشحن (جاهز للشحن)'
            : 'Rollback to Ready to Ship'
        }
      >
        <div className="space-y-4 text-sm text-text-strong">
          <Alert
            variant="warning"
            title={
              isArabic
                ? 'تنبيه: سيتم عكس المخزون وإلغاء الاستلام'
                : 'Warning: Inventory will be reversed and return cancelled'
            }
          >
            {isArabic
              ? `سيتم سحب كامل الكمية المستلمة في المرتجع (${omsReturn.returnNumber || omsReturn.id}) من موقع المرتجعات بحركة تعويضية في السجل، وإعادة الطلب (${omsReturn.omsOrder?.orderNumber ?? omsReturn.omsOrderId}) لدورة الشحن.`
              : `The received quantities for return (${omsReturn.returnNumber || omsReturn.id}) will be deducted from the Returns location with a compensating ledger entry, and the order (${omsReturn.omsOrder?.orderNumber ?? omsReturn.omsOrderId}) will return to the shipping workflow.`}
          </Alert>
          {rollbackTarget === 'out_for_delivery' ? (
            <div className="rounded-lg border border-status-info-border bg-status-info-bg p-3 text-xs text-status-info-fg">
              {isArabic
                ? 'الخيار (أ): سيتم إنشاء طلب إعادة شحن فوري مع الناقل الأصلي عبر الـ API. لن يتم تحويل حالة الطلب إلى "خارج للتسليم" إلا بعد تأكيد قبول الناقل للشحنة بنجاح.'
                : 'Option A: An immediate reshipment will be submitted to the original carrier via API. The order will NOT advance to Out for Delivery unless the carrier API confirms acceptance.'}
            </div>
          ) : (
            <div className="rounded-lg border border-status-info-border bg-status-info-bg p-3 text-xs text-status-info-fg">
              {isArabic
                ? 'الخيار (ب): سيعود الطلب إلى "جاهز للشحن" في مرحلة "تفاصيل الشحن". لن يتم إرسال أي شحنة للناقل تلقائياً، مما يتيح لك مراجعة وتعديل البيانات واختيار شركة شحن أخرى.'
                : 'Option B: The order will return to Ready to Ship / Shipping Details. No shipment is created automatically, allowing you to review details and select another carrier.'}
            </div>
          )}
          <p className="text-text-muted">
            {isArabic
              ? 'يرجى التأكد من أن البضاعة ما زالت موجودة في موقع المرتجعات ولم يتم نقلها أو صرفها لطلب آخر.'
              : 'Please ensure that the inventory is still untouched in the Returns location and has not been transferred or allocated to another order.'}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setRollbackTarget(null)}>
              {isArabic ? 'إلغاء' : 'Cancel'}
            </Button>
            <Button
              variant="danger"
              loading={rollbackMut.isPending}
              onClick={() => rollbackTarget && rollbackMut.mutate(rollbackTarget)}
            >
              <Icon name="rotate-ccw" />
              {isArabic ? 'تأكيد التراجع وعكس المخزون' : 'Confirm Rollback'}
            </Button>
          </div>
        </div>
      </Modal>
    </Page>
  );
}

export function OmsReturnDetailPage() {
  const { id = '' } = useParams<{ id: string }>();

  const query = useQuery({
    queryKey: ['oms-return', id],
    queryFn: () => OmsReturnsApi.get(id),
    enabled: !!id,
  });

  if (!id) return null;
  if (query.isLoading) {
    return (
      <div className="space-y-4 animate-enter">
        <Skeleton height={20} width="30%" />
        <Skeleton height={180} />
        <Skeleton height={220} />
      </div>
    );
  }
  if (query.isError || !query.data) {
    return (
      <div className="animate-enter">
        <Alert variant="error" title={tr('Failed to load OMS return.', 'تعذر تحميل مرتجع OMS.')} />
      </div>
    );
  }

  return <AdminOmsReturnSummary omsReturn={query.data} />;
}
