import { statusLabel } from '../../../shared/design-system-next/lib/statusMeta';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';

import { Alert, Card, Skeleton } from '@ds';
import { Icon, Page, PageHead, StatusPill } from '@ds5';
import { api } from '../api/client';
import { CodApi, OmsApi, OmsReturnsApi } from '../api/oms';
import { OmsChangeCarrierControl } from '../components/oms/OmsChangeCarrier';
import { OmsOrderFormModal } from '../components/oms/OmsOrderFormModal';
import { CreateOmsReturnModal } from '../components/oms/CreateOmsReturnModal';
import { OmsOrderTrackingPanel } from '../components/oms/OmsOrderTrackingPanel';
import { OmsFollowUpPanel } from '../components/oms/OmsFollowUpPanel';
import { OmsShipmentMovementPanel } from '../components/oms/OmsShipmentMovementPanel';
import { OmsCarrierEventsPanel } from '../components/oms/OmsCarrierEventsPanel';
import { OmsStatusBadge } from '../components/oms/OmsStatusBadge';
import { WhatsAppButton } from '../components/oms/WhatsAppButton';
import { Button } from '../components/Button';
import { ConfirmModal } from '../components/ConfirmModal';
import { Modal } from '../components/Modal';
import { TextField } from '../components/TextField';
import { useToast } from '../components/ToastProvider';
import { useAuth } from '../auth/AuthContext';
import { canEditCodAmount, canOfferZeroCod, hasFinanceLevel } from '../lib/finance-access';
import { codEditLinesFromOrder } from '../lib/cod-amount-edit';
import { CodAmountModal } from '../components/oms/CodAmountEditor';
import { ZeroCodModal } from '../components/oms/ZeroCodModal';
import { canAccessPath, canSeeMoney, isFixedReadOnlyRole, isReadOnlyRole } from '../lib/rbac';
import { OmsEditShippingFeeModal } from '../components/oms/OmsEditShippingFeeModal';
import { OmsOrderEditModal } from '../components/oms/OmsOrderEditModal';
import { adminEditPlan } from '../lib/oms-admin-edit';
import { OmsCarrierCostModal } from '../components/oms/OmsCarrierCostModal';
import { carrierCostLine, marginText } from '../lib/shipping-fee-rates';
import { CancelShipmentModal } from '../components/oms/CancelShipmentModal';
import { DeleteOrderPermanentlyModal } from '../components/oms/DeleteOrderPermanentlyModal';
import { QK } from '../constants/query-keys';
import {
  mapOmsCommercialDisplayStatus,
} from '../lib/oms-commercial-status';
import { isOmsAdminSingleCancellableStatus } from '../lib/oms-order-cancel';
import { CancelOrderModal, CANCEL_REASON_MIN } from '../components/oms/CancelOrderModal';
import { RecordFailedAttemptModal } from '../components/oms/RecordFailedAttemptModal';
import { ArrangeReturnModal, ReturnReceiptModal } from '../components/oms/ReturnReceiptModals';
import { ResumeDeliveryModal } from '../components/oms/ResumeDeliveryModal';
import { canResumeDelivery } from '../lib/oms-resume-delivery';
import { canArrangeReturn } from '../lib/m1-05-return-receipt';
import { canRecordFailedAttempt } from '../lib/oms-failed-attempt';
import { RevertCancelModal } from '../components/oms/RevertCancelModal';
import { OmsCancellationPanel } from '../components/oms/OmsCancellationPanel';
import { showPermanentDelete } from '../lib/oms-order-delete';
import { deliveryRevertBlock } from '../lib/oms-delivery-revert';
import { isOmsReturnEligibleStatus } from '../lib/oms-return-eligibility';
import { orderOperationalStage, orderMainStatus } from '../lib/oms-operational-stage';
import { tr, isArabicUi } from '../lib/ui-text';
import { needsMeasuringIntro, needsMeasuringText } from '../lib/oms-needs-measuring';

type CarrierCostView = {
  carrierQuote: string | null;
  carrierQuoteCurrency: string | null;
  shipments: Array<{
    id: string;
    providerCode: string;
    actualCost: string | null;
    actualCostCurrency: string | null;
    history: Array<{
      id: string;
      previousAmount: string | null;
      previousCurrency: string | null;
      amount: string;
      currency: string | null;
      source: string;
      eventAt: string | null;
    }>;
  }>;
};

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <div className="text-xs font-medium text-text-muted">{label}</div>
      <div className="mt-0.5 text-sm text-text-strong">{value}</div>
    </div>
  );
}

function fmtMoney(value: string | null | undefined, currency?: string | null): string {
  if (!value) return '—';
  return `${value}${currency ? ` ${currency}` : ''}`;
}

export function OmsOrderDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  // M1-06 (D-136): the fixed read-only roles get no write button; money-hidden roles get no money card.
  const readOnly = isFixedReadOnlyRole(user?.role);
  const showMoney = canSeeMoney(user?.role);
  // M1-06: OMS read-only cannot open WMS pages, so their numbers show as plain text.
  const canOpenWms = !user?.role || canAccessPath(user.role, '/orders/outbound');

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [failedAttemptOpen, setFailedAttemptOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [undoCancelOpen, setUndoCancelOpen] = useState(false);
  const [cancelShipmentOpen, setCancelShipmentOpen] = useState(false);
  const [rollbackOfdOpen, setRollbackOfdOpen] = useState(false);
  const [resumeOpen, setResumeOpen] = useState(false);
  const [rollbackReadyOpen, setRollbackReadyOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [shippingFeeAfterOpen, setShippingFeeAfterOpen] = useState(false);
  const [editShippingFeeOpen, setEditShippingFeeOpen] = useState(false);
  const [limitedEditOpen, setLimitedEditOpen] = useState(false);
  const [carrierCostOpen, setCarrierCostOpen] = useState(false);
  const [revertOpen, setRevertOpen] = useState(false);
  const [shippingFeeAfter, setShippingFeeAfter] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [revertReason, setRevertReason] = useState('');

  const openShippingFeeRequested = Boolean((location.state as { openShippingFee?: boolean } | null)?.openShippingFee);
  const autoOpenedShippingFeeModalRef = useRef(false);

  const orderQuery = useQuery({
    queryKey: [...QK.omsOrders, id],
    queryFn: () => OmsApi.getOrder(id),
    enabled: !!id,
  });

  const codQuery = useQuery({
    queryKey: ['cod-by-order', id],
    queryFn: () => CodApi.byOrder(id),
    // FIN-0002: COD is read only by finance readers and operators.
    enabled: !!id && hasFinanceLevel(user?.role, 'cod-read'),
  });

  const canSeeCarrierCost =
    user?.role === 'super_admin' || user?.role === 'wh_manager' || user?.role === 'finance';
  const canSeeCarrierHistory = user?.role === 'super_admin' || user?.role === 'wh_manager';
  const carrierCostQuery = useQuery({
    queryKey: ['carrier-costs', id],
    queryFn: () =>
      api.get<CarrierCostView>(`/shipping/orders/${id}/carrier-costs`).then((response) => response.data),
    enabled: !!id && canSeeCarrierHistory,
  });

  const returnsQuery = useQuery({
    queryKey: ['oms-returns', 'by-order', id],
    queryFn: () => OmsReturnsApi.list({ omsOrderId: id, limit: 20 }),
    enabled: !!id,
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: [...QK.omsOrders, id] });
    void qc.invalidateQueries({ queryKey: QK.omsOrders });
    void qc.invalidateQueries({ queryKey: QK.omsDashboard });
    void qc.invalidateQueries({ queryKey: ['cod-by-order', id] });
    void qc.invalidateQueries({ queryKey: ['oms-returns', 'by-order', id] });
  };

  const onDeletedPermanently = (orderNumber: string) => {
    setDeleteOpen(false);
    toast.success(tr(`${orderNumber} was deleted permanently.`, `تم حذف ${orderNumber} نهائيًا.`));
    void qc.invalidateQueries({ queryKey: QK.omsOrders });
    navigate('/orders/oms');
  };

  // D-146: change the COD (0 allowed, or broken units taken off), with a reason.
  const [codEditOpen, setCodEditOpen] = useState(false);
  // D-142: a delivered order's product was broken: its COD becomes 0, the order stays Delivered.
  const [zeroCodOpen, setZeroCodOpen] = useState(false);
  const [zeroCodError, setZeroCodError] = useState<string | null>(null);
  const zeroCodMut = useMutation({
    mutationFn: (reason: string) => CodApi.zeroAfterDelivery(codQuery.data!.id, reason),
    onSuccess: () => {
      setZeroCodOpen(false);
      toast.success(tr('The COD is now 0. The order stays Delivered.', 'أصبح مبلغ التحصيل صفراً. يبقى الطلب مُسلَّماً.'));
      invalidate();
    },
    onError: (e: Error) => setZeroCodError(e.message),
  });

  const approveMut = useMutation({
    mutationFn: () => OmsApi.approve(id),
    onSuccess: () => {
      toast.success(tr('Order approved.', 'تمت الموافقة على الطلب.'));
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const setShippingFeeAfterMut = useMutation({
    mutationFn: () => {
      const fee = shippingFeeAfter.trim();
      if (!fee) throw new Error(tr('Enter a shipping fee.', 'أدخل رسوم الشحن.'));
      return OmsApi.update(id, { shippingFee: Number(fee) });
    },
    onSuccess: () => {
      toast.success(tr('Shipping fee updated.', 'تم تحديث رسوم الشحن.'));
      setShippingFeeAfterOpen(false);
      setShippingFeeAfter('');
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const rejectMut = useMutation({
    mutationFn: () => OmsApi.reject(id, rejectReason.trim()),
    onSuccess: () => {
      toast.success(tr('Order rejected.', 'تم رفض الطلب.'));
      setRejectOpen(false);
      setRejectReason('');
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const onCancelDone = () => {
    toast.success(tr('Order cancelled.', 'تم إلغاء الطلب.'));
    setCancelOpen(false);
    invalidate();
    void qc.invalidateQueries({ queryKey: ['oms-cancellations', id] });
  };

  const onRevertCancelDone = () => {
    toast.success(tr('Cancellation reverted.', 'تم التراجع عن الإلغاء.'));
    setUndoCancelOpen(false);
    invalidate();
    void qc.invalidateQueries({ queryKey: ['oms-cancellations', id] });
  };

  const deliveredMut = useMutation({
    mutationFn: () => OmsApi.delivered(id),
    onSuccess: () => {
      toast.success(tr('Order marked delivered.', 'تم تعليم الطلب كمُسلَّم.'));
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // M1-05 (D-134): "Confirm return receipt" opens the receipt form (good quantity per line).
  const [receiptOpen, setReceiptOpen] = useState(false);
  // M1-05 (D-134): one-click "Arrange return" on a Delivered order.
  const [arrangeReturnOpen, setArrangeReturnOpen] = useState(false);

  // M1-01 (D-127): a failed attempt is a movement entry; the order stays Out for delivery.
  const failedAttemptMut = useMutation({
    mutationFn: (comment: string) => OmsApi.recordFailedAttempt(id, comment),
    onSuccess: () => {
      toast.success(tr('Failed attempt recorded', 'تم تسجيل محاولة التسليم الفاشلة'));
      setFailedAttemptOpen(false);
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // M1-01 (D-127): the return starts straight from Out for delivery (no Failed delivery step).
  const returnedMut = useMutation({
    mutationFn: () => OmsApi.returned(id),
    onSuccess: () => {
      toast.success(tr('Return coordinated. Stock is unchanged until the warehouse confirms receipt.', 'تم تنسيق المرتجع. لا يتغير المخزون حتى يؤكد المستودع الاستلام.'));
      invalidate();
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const rollbackReturnMut = useMutation({
    mutationFn: (targetStatus: 'out_for_delivery' | 'ready_to_ship') =>
      OmsApi.rollbackReturn(id, { targetStatus }),
    onSuccess: (res) => {
      toast.success(res.message || tr('Return rolled back successfully.', 'تم التراجع عن المرتجع بنجاح.'));
      setRollbackOfdOpen(false);
      setRollbackReadyOpen(false);
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const undoReturnMut = useMutation({
    mutationFn: () => OmsApi.undoConfirmedReturn(id),
    onSuccess: () => {
      toast.success(tr('Confirmed return undone. Order is ready to ship.', 'تم التراجع عن المرتجع المؤكد. الطلب جاهز للشحن.'));
      invalidate();
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });


  const confirmMut = useMutation({
    mutationFn: () => OmsApi.confirm(id),
    onSuccess: () => {
      toast.success(tr('Order confirmed (waiting for admin approval).', 'تم تأكيد الطلب (بانتظار موافقة المسؤول).'));
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const revertDeliveryMut = useMutation({
    mutationFn: () => OmsApi.revertDelivery(id, revertReason.trim()),
    onSuccess: () => {
      toast.success(tr('Delivery reverted to shipped.', 'تمت إعادة التسليم إلى حالة الشحن.'));
      setRevertOpen(false);
      setRevertReason('');
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const retryCodMut = useMutation({
    mutationFn: () => CodApi.retryGeneration(id),
    onSuccess: () => {
      toast.success(tr('COD generation retried.', 'تمت إعادة محاولة إنشاء الدفع عند الاستلام.'));
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const order = orderQuery.data;
  const commercial = order ? mapOmsCommercialDisplayStatus(order.status) : null;

  // Auto-open the "Specify shipping fee" modal when coming from the /orders/oms row actions.
  // Must be declared before any early-return (loading/error) paths to keep React hook order stable.
  // Auto-open the shipping fee adjustment modal when coming with openShippingFee in navigation state.
  useEffect(() => {
    if (!openShippingFeeRequested) return;
    if (autoOpenedShippingFeeModalRef.current) return;
    if (!order) return;
    setEditShippingFeeOpen(true);
    autoOpenedShippingFeeModalRef.current = true;
  }, [openShippingFeeRequested, order]);

  if (orderQuery.isLoading) {
    return (
      <Page>
        <Link to="/orders/oms" className="ed-back">
          <Icon name="chevron-left" />{tr('Back to OMS orders', 'العودة إلى طلبات OMS')}</Link>
        <Card className="p-5 sm:p-6">
          <div className="space-y-4" aria-busy="true">
            <Skeleton height={28} width="40%" />
            <Skeleton height={140} />
          </div>
        </Card>
      </Page>
    );
  }
  if (orderQuery.isError || !order) {
    return (
      <Page>
        <Link to="/orders/oms" className="ed-back">
          <Icon name="chevron-left" />{tr('Back to OMS orders', 'العودة إلى طلبات OMS')}</Link>
        <Alert variant="error" title={tr('Could not load OMS order.', 'تعذر تحميل طلب OMS.')} />
      </Page>
    );
  }

  const total = order.total ?? order.subtotal ?? null;
  const outboundId = order.linkedOutboundOrder?.id ?? order.outboundOrderId;
  const canConfirm =
    commercial === 'waiting_for_confirmation';
  const canApprove =
    commercial === 'confirmed_waiting_for_admin_approval' && !order.needsInformation && !order.needsMeasuring?.length;
  const canReject =
    commercial === 'confirmed_waiting_for_admin_approval' ||
    commercial === 'waiting_for_confirmation';
  // Owner 2026-12-11: the full edit stays open after picking while the server allows products and
  // details (until the shipment is sent to a carrier or the order left the warehouse).
  const canEditCommercial =
    commercial === 'waiting_for_confirmation' ||
    commercial === 'confirmed_waiting_for_admin_approval' ||
    commercial === 'processing' ||
    (order.editRules?.lines?.editable === true && order.editRules?.details?.editable === true);
  // M1-01 (D-127): `commercial === 'shipped'` is Out for delivery, including legacy shipped / failed_delivery rows.
  const canMarkDelivered = commercial === 'shipped';
  const canRecordFailed = canRecordFailedAttempt(order.status);
  const canConfirmReturnReceipt = order.status === 'return_pending_receipt';
  // P-009: the customer accepted after all and the parcel is still with the carrier.
  const canResume = canResumeDelivery(order.status);
  const canUndoConfirmedReturn = user?.role === 'super_admin' && order.status === 'returned';
  const stage = order ? orderOperationalStage(order) : null;
  const canCancelShipment = order.status === 'ready_to_ship' && stage === 'shipping_confirmation';
  const canRollbackReturn = order.status === 'returned';
  // D-126 (D-007): reverting a delivery invalidates the COD, a finance write.
  const canRevertDelivery = commercial === 'delivered' && hasFinanceLevel(user?.role, 'write');
  // M1-02: an Available (or locked) COD refuses the revert; say why before the admin types a reason.
  const revertBlockedReason = deliveryRevertBlock(order?.codStatus);
  const canUndoCancel = Boolean(order.canRevertCancel);
  const canCancel = isOmsAdminSingleCancellableStatus(order.status);
  const canCreateReturn = isOmsReturnEligibleStatus(order.status);
  const canDelete = showPermanentDelete(order.status, user?.role);
  const canRetryCod = order.codGenerationStatus === 'failed' && hasFinanceLevel(user?.role, 'write');
  const canEditShippingFee =
    !user ||
    user?.role === 'super_admin' ||
    user?.role === 'wh_manager' ||
    user?.role === 'admin' ||
    user?.authGroup === 'ADMIN';

  const editPlan = adminEditPlan({
    canEditCommercial: canEditCommercial && !isReadOnlyRole(user?.role),
    canEditShippingFee: canEditShippingFee && !isReadOnlyRole(user?.role),
    canCorrectCod: hasFinanceLevel(user?.role, 'write'),
    codRecord: codQuery.data ? { id: codQuery.data.id, status: codQuery.data.status } : null,
    linesLockedReason: order.editRules && !order.editRules.lines.editable ? order.editRules.lines.reason : null,
    canEditContact:
      (order.editRules?.contact?.editable ?? !['cancelled', 'rejected'].includes(order.status)) &&
      !isReadOnlyRole(user?.role),
  });

  return (
    <Page>
      <Link to="/orders/oms" className="ed-back">
        <Icon name="chevron-left" />{tr('Back to OMS orders', 'العودة إلى طلبات OMS')}</Link>

      <PageHead
        title={`OMS ${order.orderNumber}`}
        subtitle={order.company?.name ?? undefined}
        actions={
          readOnly ? null : (
          <div className="flex flex-wrap justify-end gap-2">
            {order.status !== 'cancelled' ? (
              <Button
                variant="secondary"
                onClick={() => window.open(`/orders/oms/${order.id}/waybill`, '_blank')}
              >
                <Icon name="file-text" />
                <span>بوليصة الشحن (Waybill)</span>
              </Button>
            ) : null}
            {canConfirm ? (
              <Button loading={confirmMut.isPending} onClick={() => confirmMut.mutate()}>{tr('Confirm order', 'تأكيد الطلب')}</Button>
            ) : null}
            {canApprove ? (
              <Button loading={approveMut.isPending} onClick={() => approveMut.mutate()}>{tr('Approve', 'موافقة')}</Button>
            ) : null}
            {canReject ? (
              <Button variant="secondary" onClick={() => setRejectOpen(true)}>{tr('Reject', 'رفض')}</Button>
            ) : null}
            {canCancelShipment ? (
              <Button
                variant="secondary"
                onClick={() => setCancelShipmentOpen(true)}
              >
                <Icon name="ban" />{tr('Cancel Shipment', 'إلغاء الشحنة')}</Button>
            ) : null}
            {canMarkDelivered ? (
              <Button loading={deliveredMut.isPending} onClick={() => deliveredMut.mutate()}>{tr('Mark delivered', 'تعليم كمُسلَّم')}</Button>
            ) : null}
            {canRecordFailed ? (
              <Button variant="secondary" onClick={() => setFailedAttemptOpen(true)}>{tr('Record failed attempt', 'تسجيل محاولة فاشلة')}</Button>
            ) : null}
            {canRecordFailed ? (
              <Button
                variant="secondary"
                loading={returnedMut.isPending}
                onClick={() => returnedMut.mutate()}
              >{tr('Return pending receipt', 'مرتجع بانتظار الاستلام')}</Button>
            ) : null}
            {canConfirmReturnReceipt ? (
              <Button onClick={() => setReceiptOpen(true)}>{tr('Confirm return receipt', 'تأكيد استلام المرتجع')}</Button>
            ) : null}
            {canResume ? (
              <Button variant="secondary" onClick={() => setResumeOpen(true)}>
                <Icon name="truck" />{tr('Back to out for delivery', 'إعادة إلى خارج للتسليم')}</Button>
            ) : null}
            {canRollbackReturn ? (
              <>
                <Button
                  variant="secondary"
                  onClick={() => setRollbackOfdOpen(true)}
                >
                  <Icon name="truck" />{tr('Rollback to Out for Delivery', 'التراجع إلى «خرج للتسليم»')}</Button>
                <Button
                  variant="secondary"
                  onClick={() => setRollbackReadyOpen(true)}
                >
                  <Icon name="rotate-ccw" />{tr('Rollback to Ready to Ship', 'التراجع إلى «جاهز للشحن»')}</Button>
              </>
            ) : null}
            {canUndoConfirmedReturn ? (
              <Button
                variant="secondary"
                loading={undoReturnMut.isPending}
                onClick={() => undoReturnMut.mutate()}
              >{tr('Undo confirmed return', 'التراجع عن المرتجع المؤكد')}</Button>
            ) : null}
            {canRevertDelivery ? (
              <Button variant="secondary" onClick={() => setRevertOpen(true)}>{tr('Revert delivery', 'التراجع عن التسليم')}</Button>
            ) : null}
            {canCancel ? (
              <Button
                variant="danger"
                onClick={() => setCancelOpen(true)}
                data-testid="cancel-order"
              >{tr('Cancel order', 'إلغاء الطلب')}</Button>
            ) : null}
            {canUndoCancel ? (
              <Button variant="secondary" onClick={() => setUndoCancelOpen(true)} data-testid="revert-cancel">{tr('Revert cancellation', 'التراجع عن الإلغاء')}</Button>
            ) : null}
            {canRetryCod ? (
              <Button
                variant="secondary"
                loading={retryCodMut.isPending}
                onClick={() => retryCodMut.mutate()}
              >{tr('Retry COD', 'إعادة محاولة الدفع عند الاستلام')}</Button>
            ) : null}
            {canArrangeReturn(order.status, order.codStatus) ? (
              <Button variant="secondary" data-testid="arrange-return" onClick={() => setArrangeReturnOpen(true)}>{tr('Arrange return', 'ترتيب مرتجع')}</Button>
            ) : null}
            {canCreateReturn ? (
              <Button variant="secondary" onClick={() => setReturnOpen(true)}>{tr('Create return', 'إنشاء مرتجع')}</Button>
            ) : null}
            {outboundId ? (
              <Button variant="secondary" onClick={() => navigate(`/orders/outbound/${outboundId}`)}>{tr('Open outbound', 'فتح الصادر')}</Button>
            ) : null}
            {/* Owner (2026-12-07): one Edit replaces "Edit shipping fee". Full edit before the order leaves
                the warehouse; afterwards only the audited paths (oms-admin-edit.ts, D-004, D-133). */}
            {editPlan.mode !== 'none' ? (
              <Button
                variant="secondary"
                data-testid="order-edit"
                onClick={() => (editPlan.mode === 'full' ? setEditOpen(true) : setLimitedEditOpen(true))}
              >
                <Icon name="pencil" />{tr('Edit', 'تعديل')}</Button>
            ) : null}
            {canDelete ? (
              <Button variant="danger" onClick={() => setDeleteOpen(true)} data-testid="delete-permanently">{tr('Delete permanently', 'حذف نهائي')}</Button>
            ) : null}
          </div>
          )
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <OmsStatusBadge
          status={orderMainStatus(order)}
          needsInformation={order.needsInformation}
          partiallyDelivered={order.partiallyDelivered}
          editedByClient={order.editedByClient}
          needsFollowUp={Boolean(order.needsFollowUp)}
        />
        {order.rejectionReason ? (
          <StatusPill tone="danger">{tr('Rejected: ', 'مرفوض: ')}{order.rejectionReason}</StatusPill>
        ) : null}
      </div>

      {/* M1-07 (D-131): change the carrier before the carrier has the parcel; the reason shows after. */}
      <OmsChangeCarrierControl order={order} onChanged={invalidate} />

      {/* M1-07 (D-131): once picking started or the order left the warehouse, say why the products are locked. */}
      {order.editRules && !order.editRules.lines.editable && order.status !== 'cancelled' ? (
        <p data-testid="order-lines-locked" className="text-xs text-text-muted">
          {order.editRules.lines.reason}
        </p>
      ) : null}

      {order.codGenerationStatus === 'failed' ? (
        <div
          role="alert"
          data-testid="cod-generation-failed"
          className="rounded-lg border border-status-error-border bg-status-error-bg px-4 py-3 text-sm text-status-error-fg"
        >
          <div className="font-semibold">{tr('COD not created', 'لم يتم إنشاء سجل الدفع عند الاستلام')}</div>
          <div className="mt-0.5">
            {order.codGenerationError || tr('The COD record could not be created for this delivered order.', 'تعذر إنشاء سجل الدفع عند الاستلام لهذا الطلب المُسلَّم.')}
            {canRetryCod ? tr(' Fix the cause, then use Retry COD.', ' أصلح السبب، ثم استخدم إعادة محاولة الدفع عند الاستلام.') : tr(' A finance user can retry it.', ' يمكن لمستخدم مالي إعادة المحاولة.')}
          </div>
        </div>
      ) : null}

      {needsMeasuringText(order.needsMeasuring, isArabicUi()) ? (
        <Alert variant="info" title={tr('Waiting for measurements', 'بانتظار القياس')}>
          <p>{needsMeasuringIntro(isArabicUi())}</p>
          <ul className="mt-2 flex flex-wrap gap-2" data-testid="needs-measuring-products">
            {(order.needsMeasuring ?? []).map((sku) => {
              const line = order.lines.find((l) => l.product?.sku === sku);
              const name = line?.product?.name;
              const productId = line?.productId ?? line?.product?.id;
              return (
                <li key={sku}>
                  <Link
                    // Opens the product's edit form at its weight and dimensions (as Needs attention does).
                    to={productId ? `/products?edit=${encodeURIComponent(productId)}` : `/products/${encodeURIComponent(sku)}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-card px-2 py-1 text-xs font-medium text-text-strong hover:border-primary hover:text-primary"
                  >
                    {name ? <span>{name}</span> : null}
                    <span className="font-mono text-text-muted">{sku}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Alert>
      ) : null}

      {order.needsInformation ? (
        <Alert variant="warning" title={tr('Incomplete Order', 'طلب غير مكتمل')}>{tr('Shipping/Delivery information is incomplete. Use Edit to complete Governorate, City / Region, and Town / Neighborhood before this order can be approved.', 'معلومات الشحن/التسليم غير مكتملة. استخدم تعديل لإكمال المحافظة والمدينة / المنطقة والبلدة / الحي قبل الموافقة على هذا الطلب.')}</Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card padding="none">
            <Card.Header>
              <div className="flex w-full items-center justify-between gap-2">
                <Card.Title>{tr('Recipient & shipping', 'المستلم والشحن')}</Card.Title>
                <button
                  type="button"
                  className="rounded-lg border border-border bg-surface-card px-2.5 py-1 text-xs font-medium text-text-strong hover:bg-surface-sunken"
                  onClick={() => {
                    // One quick block: order, recipient, address, carrier and tracking number.
                    const text = [
                      tr(`Order: ${order.orderNumber}`, `الطلب: ${order.orderNumber}`),
                      tr(`Recipient: ${order.recipientName ?? '—'}`, `المستلم: ${order.recipientName ?? '—'}`),
                      tr(`Phone: ${order.recipientPhone ?? '—'}`, `الهاتف: ${order.recipientPhone ?? '—'}`),
                      tr(`Address: ${[order.city, order.district, order.addressLine1, order.addressLine2 || order.destinationAddress]
                        .filter(Boolean)
                        .join(', ') || '—'}`, `العنوان: ${[order.city, order.district, order.addressLine1, order.addressLine2 || order.destinationAddress]
                        .filter(Boolean)
                        .join(', ') || '—'}`),
                      tr(`Carrier: ${order.shippingCarrierName || order.carrier || '—'}`, `شركة الشحن: ${order.shippingCarrierName || order.carrier || '—'}`),
                      tr(`Tracking: ${order.awbPending ? 'Carrier AWB pending' : order.trackingNumber ?? '—'}`, `التتبع: ${order.awbPending ? 'رقم بوليصة شركة الشحن قيد الانتظار' : order.trackingNumber ?? '—'}`),
                    ].join('\n');
                    void navigator.clipboard
                      .writeText(text)
                      .then(() => toast.success(tr('Shipment info copied.', 'تم نسخ معلومات الشحنة.')))
                      .catch(() => toast.error(tr('Could not copy. Allow clipboard access and try again.', 'تعذر النسخ. اسمح بالوصول إلى الحافظة وحاول مجددًا.')));
                  }}
                >{tr('Copy shipment info', 'نسخ معلومات الشحنة')}</button>
              </div>
            </Card.Header>
            <Card.Body className="px-4 py-4 sm:px-5">
              <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
                <Field label={tr('Recipient', 'المستلم')} value={order.recipientName ?? '—'} />
                <Field label="Phone" {...((isArabicUi() ? { label: 'الهاتف' } : {}) as object)} value={<>{order.recipientPhone ?? '—'}<WhatsAppButton order={order} /></>} />
                <Field label={tr('Governorate', 'المحافظة')} value={order.city ?? '—'} />
                <Field label={tr('City / Region', 'المدينة / المنطقة')} value={order.district ?? '—'} />
                <Field label={tr('Town / Neighborhood', 'البلدة / الحي')} value={order.addressLine1 ?? '—'} />
                <Field
                  label={tr('Detailed Address', 'العنوان التفصيلي')}
                  value={order.addressLine2 || order.destinationAddress || '—'}
                />
                <Field
                  label={tr('Carrier', 'شركة الشحن')}
                  value={order.shippingCarrierName || order.carrier || '—'}
                />
                <Field
                  label={tr('Tracking', 'التتبع')}
                  value={
                    order.awbPending
                      ? tr('Carrier AWB pending', 'رقم بوليصة شركة الشحن قيد الانتظار')
                      : order.trackingNumber ?? '—'
                  }
                />
                {order.cancellationUnconfirmed ? (
                  <div className="sm:col-span-2 rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-xs text-status-warning-fg">{tr('Babel did not return this shipment. Cancellation is not confirmed; the current carrier and AWB stay assigned.', 'لم تُرجع Babel هذه الشحنة. الإلغاء غير مؤكد؛ تبقى شركة الشحن ورقم البوليصة الحاليان معيَّنين.')}</div>
                ) : null}
                {order.deliveryInstructions ? (
                  <div className="sm:col-span-2">
                    <Field label={tr('Instructions', 'التعليمات')} value={order.deliveryInstructions} />
                  </div>
                ) : null}
              </div>
            </Card.Body>
          </Card>

          <Card padding="none" className="overflow-hidden">
            <Card.Header>
              <Card.Title>{tr('Line items', 'بنود الطلب')}</Card.Title>
              <span className="text-xs font-medium text-text-muted">
                {order.lines.length} {order.lines.length === 1 ? tr('item', 'عنصر') : tr('items', 'عناصر')}
              </span>
            </Card.Header>
            <div className="overflow-x-auto">
              <table className="ed-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{tr('SKU', 'رمز SKU')}</th>
                    <th>{tr('Product', 'المنتج')}</th>
                    <th className="ed-right ed-num">{tr('Qty', 'الكمية')}</th>
                    {showMoney ? <th className="ed-right ed-num">{tr('Price', 'السعر')}</th> : null}
                    {showMoney ? <th className="ed-right ed-num">{tr('Line total', 'إجمالي البند')}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {order.lines.map((line) => (
                    <tr key={line.id}>
                      <td className="text-text-muted">{line.lineNumber}</td>
                      <td className="font-mono text-text-muted">
                        {line.product?.sku ?? '—'}
                      </td>
                      <td>
                        {line.product?.name ?? line.productId}
                      </td>
                      <td className="ed-right ed-num">
                        {line.requestedQuantity}
                      </td>
                      {showMoney ? (
                        <td className="ed-right ed-num">
                          {line.unitPrice ?? '—'}
                        </td>
                      ) : null}
                      {showMoney ? (
                        <td className="ed-right ed-num">
                          {line.lineTotal ?? '—'}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card padding="none" className="overflow-hidden">
            <Card.Header>
              <div>
                <Card.Title>{tr('Inbound Traceability', 'تتبع مصدر الوارد')}</Card.Title>
                <p className="mt-0.5 text-xs text-text-muted">{tr('Source inbound receipts supplying inventory for this order', 'إيصالات الوارد التي تزود المخزون لهذا الطلب')}</p>
              </div>
              <span className="text-xs font-medium text-text-muted">
                {(order.inboundTraceability ?? []).length}{' '}
                {(order.inboundTraceability ?? []).length === 1 ? tr('source', 'مصدر') : tr('sources', 'مصادر')}
              </span>
            </Card.Header>
            <div className="overflow-x-auto">
              <table className="ed-table">
                <thead>
                  <tr>
                    <th>{tr('Product', 'المنتج')}</th>
                    <th>{tr('SKU', 'رمز SKU')}</th>
                    <th>{tr('Source Inbound Order', 'طلب الوارد المصدر')}</th>
                    <th className="ed-right ed-num">{tr('Quantity Used', 'الكمية المستخدمة')}</th>
                    <th className="text-center">{tr('Status', 'الحالة')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(order.inboundTraceability ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-sm text-text-muted">{tr('No inbound traceability records recorded for this order.', 'لا توجد سجلات تتبع وارد لهذا الطلب.')}</td>
                    </tr>
                  ) : (
                    (order.inboundTraceability ?? []).map((item, idx) => (
                      <tr key={item.id ?? `${item.productId}-${item.inboundOrderId ?? idx}`}>
                        <td>
                          {item.productName}
                        </td>
                        <td className="font-mono text-text-muted">
                          {item.productSku}
                        </td>
                        <td>
                          {item.inboundOrderId && item.inboundOrderNumber && !canOpenWms ? (
                            <span className="font-medium">{item.inboundOrderNumber}</span>
                          ) : item.inboundOrderId && item.inboundOrderNumber ? (
                            <Link
                              to={`/orders/inbound/${item.inboundOrderId}`}
                              className="font-medium text-brand-700 hover:underline dark:text-brand-400"
                            >
                              {item.inboundOrderNumber}
                            </Link>
                          ) : (
                            <span className="text-xs italic text-text-muted">
                              {item.status === 'source_not_recorded'
                                ? tr('Source not recorded', 'المصدر غير مسجل')
                                : tr('Not yet allocated', 'لم يُخصص بعد')}
                            </span>
                          )}
                        </td>
                        <td className="ed-right ed-num">
                          {item.quantity}
                        </td>
                        <td className="text-center">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                              item.status === 'fulfilled'
                                ? 'bg-status-success-bg text-status-success-fg'
                                : item.status === 'allocated'
                                  ? 'bg-status-info-bg text-status-info-fg'
                                  : 'bg-surface-card-muted text-text-muted'
                            }`}
                          >
                            {item.status === 'fulfilled'
                              ? tr('Fulfilled', 'منفَّذ')
                              : item.status === 'allocated'
                                ? tr('Allocated', 'مخصص')
                                : item.status === 'source_not_recorded'
                                  ? tr('Unrecorded', 'غير مسجل')
                                  : tr('Unfulfilled', 'غير منفَّذ')}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          {order.notes ? (
            <Card padding="none">
              <Card.Header>
                <Card.Title>{tr('Notes', 'ملاحظات')}</Card.Title>
              </Card.Header>
              <Card.Body className="px-4 py-4 sm:px-5">
                <p className="whitespace-pre-wrap text-sm text-text-body">{order.notes}</p>
              </Card.Body>
            </Card>
          ) : null}

          <Card padding="none">
            <Card.Header>
              <Card.Title>{tr('Returns', 'المرتجعات')}</Card.Title>
            </Card.Header>
            <Card.Body className="px-4 py-4 sm:px-5">
              {(returnsQuery.data?.items ?? []).length === 0 ? (
                <p className="text-sm text-text-muted">
                  {canCreateReturn
                    ? tr('No returns yet. Use Create return to open a return request.', 'لا توجد مرتجعات بعد. استخدم إنشاء مرتجع لفتح طلب مرتجع.')
                    : tr('No returns for this order.', 'لا توجد مرتجعات لهذا الطلب.')}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="ed-table">
                    <thead>
                      <tr>
                        <th>{tr('Return #', 'رقم المرتجع')}</th>
                        <th>{tr('Status', 'الحالة')}</th>
                        <th>{tr('Reason', 'السبب')}</th>
                        <th>{tr('Created', 'تاريخ الإنشاء')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(returnsQuery.data?.items ?? []).map((ret) => (
                        <tr key={ret.id}>
                          <td>
                            <Link
                              to={`/oms/returns/${ret.id}`}
                              className="font-medium text-brand-700 hover:underline"
                            >
                              {ret.returnNumber}
                            </Link>
                          </td>
                          <td>{isArabicUi() ? statusLabel(ret.status, true) : ret.status.replace(/_/g, ' ')}</td>
                          <td>{ret.reason ?? '—'}</td>
                          <td>
                            {new Date(ret.createdAt).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card.Body>
          </Card>
        </div>

        <div className="space-y-5">
          <Card padding="none">
            <Card.Header>
              <Card.Title>{tr('Order details', 'تفاصيل الطلب')}</Card.Title>
            </Card.Header>
            <Card.Body className="px-4 py-4 sm:px-5">
              <div className="space-y-3">
                <Field label={tr('Order #', 'رقم الطلب')} value={order.orderNumber} />
                {outboundId ? (
                  <Field
                    label={tr('Outbound Order', 'طلب الصادر')}
                    value={
                      !canOpenWms ? (
                        <span className="font-medium">{order.linkedOutboundOrder?.orderNumber ?? outboundId}</span>
                      ) : (
                      <Link
                        to={`/orders/outbound/${outboundId}`}
                        className="font-medium text-brand-700 hover:underline dark:text-brand-400"
                      >
                        {order.linkedOutboundOrder?.orderNumber ?? outboundId}
                      </Link>
                      )
                    }
                  />
                ) : null}
                <Field label={tr('Client', 'العميل')} value={order.company?.name ?? '—'} />
                <Field label={tr('Client reference', 'مرجع العميل')} value={order.clientReference ?? '—'} />
                <Field
                  label={tr('Required ship', 'تاريخ الشحن المطلوب')}
                  value={new Date(order.requiredShipDate).toLocaleDateString()}
                />
                <Field
                  label={tr('Submitted', 'تاريخ الإرسال')}
                  value={
                    order.submittedAt ? new Date(order.submittedAt).toLocaleString() : '—'
                  }
                />
                <Field
                  label={tr('Created', 'تاريخ الإنشاء')}
                  value={new Date(order.createdAt).toLocaleString()}
                />
                {order.warehouseStatus ? (
                  <Field label={tr('Warehouse status', 'حالة المستودع')} value={isArabicUi() && order.warehouseStatus ? statusLabel(order.warehouseStatus, true) : order.warehouseStatus} />
                ) : null}
              </div>
            </Card.Body>
          </Card>

          {/* M1-06 (D-136 d): no money card for the roles whose API carries no money. */}
          {showMoney ? (
          <Card padding="none">
            <Card.Header>
              <Card.Title>{tr('Pricing & COD', 'التسعير والدفع عند الاستلام')}</Card.Title>
            </Card.Header>
            <Card.Body className="px-4 py-4 sm:px-5">
              <div className="space-y-3">
                <Field label={tr('Payment', 'الدفع')} value={(isArabicUi() ? ({ cod: 'الدفع عند الاستلام', prepaid: 'مدفوع مسبقًا', credit: 'آجل' } as Record<string, string>)[order.paymentMethod ?? ''] : null) ?? order.paymentMethod ?? '—'} />
                <Field
                  label={tr('Client shipping rate', 'سعر الشحن للعميل')}
                  value={
                    <div className="flex items-center justify-end gap-2">
                      <span>{fmtMoney(order.shippingFee, order.currency)}</span>
                      {canEditShippingFee ? (
                        <button
                          type="button"
                          onClick={() => setEditShippingFeeOpen(true)}
                          aria-label="Edit shipping fee" {...((isArabicUi() ? { 'aria-label': 'تعديل رسوم الشحن' } : {}) as object)}
                          data-testid="order-shipping-fee-edit"
                          className="inline-flex items-center gap-1 rounded border border-border-subtle bg-surface-card px-2 py-0.5 text-xs font-semibold text-text-strong shadow-2xs hover:bg-surface-hover"
                        >
                          <i className="fa-solid fa-pen text-[10px]" aria-hidden="true" />{tr('Edit', 'تعديل')}</button>
                      ) : null}
                    </div>
                  }
                />
                {canSeeCarrierCost ? (
                  <Field
                    label={tr('Carrier quote', 'عرض سعر شركة الشحن')}
                    value={fmtMoney(
                      // Once the server answered, its quote is the truth (none after a cancelled shipment);
                      // the outbound's saved quote is only shown while that answer loads.
                      carrierCostQuery.data
                        ? carrierCostQuery.data.carrierQuote
                        : order.linkedOutboundOrder?.shippingQuotedPrice != null
                          ? String(order.linkedOutboundOrder.shippingQuotedPrice)
                          : null,
                      carrierCostQuery.data
                        ? carrierCostQuery.data.carrierQuoteCurrency
                        : order.linkedOutboundOrder?.shippingQuotedCurrency,
                    )}
                  />
                ) : null}
                {canSeeCarrierCost ? (
                  <Field
                    label={tr('Actual carrier cost', 'تكلفة الشحن الفعلية')}
                    value={
                      <div className="flex items-center justify-end gap-2">
                        {/* FIN-0035 / FIN-0213 / FIN-0037: the effective cost (manual wins); missing is shown, never 0. */}
                        <span className={order.carrierCost?.originalAmount == null || order.carrierCost?.missing === 'no_currency' ? 'font-semibold text-amber-700' : ''}>
                          {carrierCostLine(order.carrierCost, 'en')}
                        </span>
                        {canSeeCarrierHistory ? (
                          <button
                            type="button"
                            onClick={() => setCarrierCostOpen(true)}
                            className="inline-flex items-center gap-1 rounded border border-border-subtle bg-surface-card px-2 py-0.5 text-xs font-semibold text-text-strong shadow-2xs hover:bg-surface-hover"
                          >
                            <i className="fa-solid fa-pen text-[10px]" aria-hidden="true" />{tr('Edit', 'تعديل')}</button>
                        ) : null}
                      </div>
                    }
                  />
                ) : null}
                {canSeeCarrierCost ? (
                  <Field
                    label={tr('Shipping margin', 'هامش الشحن')}
                    value={
                      order.shippingMargin?.margin != null ? (
                        <span className={order.shippingMargin.loss ? 'font-semibold text-red-700' : 'font-semibold'}>
                          {marginText(order.shippingMargin, 'en')}
                        </span>
                      ) : (
                        <span className="text-text-muted">
                          {order.carrierCost?.missing === 'no_rate'
                            ? tr(
                                'Enter the exchange rate (Edit on the carrier cost) to see the margin in USD',
                                'أدخل سعر الصرف (تعديل تكلفة الشحن) لرؤية الهامش بالدولار',
                              )
                            : tr('No carrier cost yet', 'لا توجد تكلفة شحن بعد')}
                        </span>
                      )
                    }
                  />
                ) : null}
                <Field
                  label={tr('Subtotal', 'المجموع الفرعي')}
                  value={
                    <span className="font-semibold">
                      {fmtMoney(order.subtotal ?? total, order.currency)}
                    </span>
                  }
                />
                <Field
                  label={tr('COD amount', 'مبلغ الدفع عند الاستلام')}
                  value={
                    <span className="inline-flex flex-wrap items-center gap-2">
                      {fmtMoney(order.codAmount, order.currency)}
                      {/* D-146: before the COD record exists the COD is changed here (after: in the COD box). */}
                      {!codQuery.isLoading && !codQuery.data && canEditCodAmount(user?.role, order, null) ? (
                        <button
                          type="button"
                          className="text-xs font-medium text-brand-700 hover:underline"
                          onClick={() => setCodEditOpen(true)}
                          data-testid="cod-change-open-order"
                        >
                          {tr('Change', 'تعديل')}
                        </button>
                      ) : null}
                    </span>
                  }
                />
                <Field label={tr('Legacy COD status', 'حالة الدفع عند الاستلام القديمة')} value={order.codStatus ?? '—'} />
              </div>
              {canSeeCarrierHistory && (carrierCostQuery.data?.shipments.length ?? 0) > 0 ? (
                <div className="mt-4 space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">{tr('Carrier cost history', 'سجل تكلفة شركة الشحن')}</h3>
                  {carrierCostQuery.data?.shipments.map((shipment) => (
                    <div key={shipment.id} className="rounded-lg border border-border-subtle p-3 text-sm">
                      <div className="text-text-body">
                        {shipment.providerCode}: {shipment.actualCost ? `${shipment.actualCost} ${shipment.actualCostCurrency ?? ''}` : tr('Pending', 'قيد الانتظار')}
                      </div>
                      {shipment.history.length === 0 ? (
                        <p className="mt-1 text-text-muted">{tr('No verified cost changes yet.', 'لا توجد تغييرات تكلفة موثقة بعد.')}</p>
                      ) : (
                        <ul className="mt-2 space-y-1 text-text-muted">
                          {shipment.history.map((change) => (
                            <li key={change.id}>
                              {change.previousAmount ?? '—'} {change.previousCurrency ?? ''} → {change.amount}{' '}
                              {change.currency ?? ''} · {change.source}
                              {change.eventAt ? ` · ${new Date(change.eventAt).toLocaleString()}` : ''}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              ) : null}
              {codQuery.data ? (
                <div className="mt-4 rounded-lg border border-border-subtle bg-surface-sunken p-4">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">{tr('COD record', 'سجل الدفع عند الاستلام')}</h3>
                    <Link
                      to={`/oms/cod/${codQuery.data.id}`}
                      className="text-xs font-medium text-brand-700 hover:underline"
                    >{tr('View details', 'عرض التفاصيل')}</Link>
                  </div>
                  {canEditCodAmount(user?.role, order, codQuery.data) ? (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface p-3">
                      <p className="text-xs text-text-muted">
                        {tr(
                          'Some units broken, or the COD must change? Change it here (0 allowed). The order stays as it is.',
                          'وحدات تالفة أو يجب تعديل المبلغ؟ عدّله هنا (يُسمح بـ 0). يبقى الطلب كما هو.',
                        )}
                      </p>
                      <Button type="button" size="sm" variant="secondary" onClick={() => setCodEditOpen(true)} data-testid="cod-change-open">
                        {tr('Change COD', 'تعديل مبلغ التحصيل')}
                      </Button>
                    </div>
                  ) : null}
                  {canOfferZeroCod(user?.role, order, codQuery.data) ? (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface p-3">
                      <p className="text-xs text-text-muted">
                        {tr(
                          'Product broken after delivery? Set the COD to 0 instead of creating a return.',
                          'المنتج تالف بعد التسليم؟ صفّر مبلغ التحصيل بدلاً من إنشاء مرتجع.',
                        )}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          setZeroCodError(null);
                          setZeroCodOpen(true);
                        }}
                        data-testid="zero-cod-open"
                      >
                        {tr('Set COD to 0', 'تصفير التحصيل')}
                      </Button>
                    </div>
                  ) : null}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={tr('Status', 'الحالة')} value={isArabicUi() ? statusLabel(codQuery.data.status, true) : codQuery.data.status.replace(/_/g, ' ')} />
                    <Field
                      label={tr('Original amount', 'المبلغ الأصلي')}
                      value={fmtMoney(codQuery.data.originalAmount, codQuery.data.currency)}
                    />
                    <Field
                      label={tr('Current amount', 'المبلغ الحالي')}
                      value={fmtMoney(codQuery.data.currentAmount, codQuery.data.currency)}
                    />
                    <Field
                      label={tr('Available at', 'متاح بتاريخ')}
                      value={
                        codQuery.data.availableAt
                          ? new Date(codQuery.data.availableAt).toLocaleString()
                          : '—'
                      }
                    />
                  </div>
                </div>
              ) : codQuery.isLoading ? (
                <p className="mt-3 text-sm text-text-muted">{tr('Loading COD record…', 'جارٍ تحميل سجل الدفع عند الاستلام…')}</p>
              ) : null}
            </Card.Body>
          </Card>
          ) : null}
        </div>
      </div>

      <OmsOrderTrackingPanel order={order} />

      {/* M1-03 (D-135): contact failures reached the threshold. Staff only; read-only roles see it without the button. */}
      <OmsFollowUpPanel
        orderId={order.id}
        flag={order.needsFollowUp}
        canAct={!isReadOnlyRole(user?.role)}
        onDone={invalidate}
      />

      <OmsShipmentMovementPanel order={order} />

      {/* Milestone 7: the cancellation (reason, stock, COD, live shipment, "Goods are back"). */}
      {order.status === 'cancelled' ? (
        <OmsCancellationPanel
          orderId={order.id}
          fallbackReason={order.cancellationReason ?? null}
          role={user?.role}
          carrierCostUsd={canSeeCarrierCost ? (order.carrierCost?.usd ?? null) : undefined}
        />
      ) : null}

      {/* Milestone 6: carrier events with their classification, the switch and staff flags. */}
      <OmsCarrierEventsPanel orderId={order.id} />

      {codEditOpen ? (
        <CodAmountModal
          open={codEditOpen}
          onClose={() => setCodEditOpen(false)}
          onDone={() => {
            toast.success(tr('COD amount changed.', 'تم تعديل مبلغ التحصيل.'));
            invalidate();
          }}
          orderId={order.id}
          codRecordId={codQuery.data?.id ?? null}
          orderNumber={order.orderNumber}
          current={Number(codQuery.data ? codQuery.data.currentAmount : order.codAmount ?? 0)}
          currency={codQuery.data?.currency ?? order.currency ?? 'USD'}
          lines={codEditLinesFromOrder(order)}
        />
      ) : null}

      {codQuery.data ? (
        <ZeroCodModal
          open={zeroCodOpen}
          orderNumber={order.orderNumber}
          currentText={fmtMoney(codQuery.data.currentAmount, codQuery.data.currency)}
          busy={zeroCodMut.isPending}
          error={zeroCodError}
          onConfirm={(reason) => zeroCodMut.mutate(reason)}
          onClose={() => setZeroCodOpen(false)}
        />
      ) : null}

      <OmsOrderFormModal
        open={editOpen}
        mode="edit"
        initial={order}
        onClose={() => setEditOpen(false)}
        onSaved={invalidate}
      />

      <DeleteOrderPermanentlyModal
        open={deleteOpen}
        order={{ id: order.id, orderNumber: order.orderNumber }}
        onClose={() => setDeleteOpen(false)}
        onDeleted={onDeletedPermanently}
      />

      <CancelOrderModal
        open={cancelOpen}
        orders={[{ id: order.id, orderNumber: order.orderNumber, status: order.status, paymentMethod: order.paymentMethod }]}
        onClose={() => setCancelOpen(false)}
        onDone={onCancelDone}
      />

      <RevertCancelModal
        open={undoCancelOpen}
        order={{ id: order.id, orderNumber: order.orderNumber }}
        onClose={() => setUndoCancelOpen(false)}
        onDone={onRevertCancelDone}
      />

      <Modal
        open={shippingFeeAfterOpen}
        onClose={() => setShippingFeeAfterOpen(false)}
        title={tr('Specify shipping fee', 'تحديد رسوم الشحن')}
      >
        <div className="space-y-4">
          <p className="text-sm text-text-body">{tr('Set or update the shipping fee after this OMS order has been delivered.', 'حدّد أو حدّث رسوم الشحن بعد تسليم طلب OMS هذا.')}</p>
          <TextField
            label={tr('Shipping fee', 'رسوم الشحن')}
            value={shippingFeeAfter}
            onChange={(e) => setShippingFeeAfter(e.target.value)}
            placeholder={order.shippingFee ?? '0'}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setShippingFeeAfterOpen(false)}>{tr('Cancel', 'إلغاء')}</Button>
            <Button loading={setShippingFeeAfterMut.isPending} onClick={() => setShippingFeeAfterMut.mutate()}>{tr('Save fee', 'حفظ الرسوم')}</Button>
          </div>
        </div>
      </Modal>

      <ReturnReceiptModal
        orderId={receiptOpen ? id : null}
        orderNumber={order.orderNumber}
        onClose={() => setReceiptOpen(false)}
        onDone={invalidate}
      />
      <ArrangeReturnModal
        order={arrangeReturnOpen ? { id, orderNumber: order.orderNumber } : null}
        onClose={() => setArrangeReturnOpen(false)}
        onDone={invalidate}
      />
      <RecordFailedAttemptModal
        open={failedAttemptOpen}
        count={1}
        busy={failedAttemptMut.isPending}
        onClose={() => setFailedAttemptOpen(false)}
        onConfirm={(comment) => failedAttemptMut.mutate(comment)}
      />
      <Modal open={rejectOpen} onClose={() => setRejectOpen(false)} title={tr('Reject OMS order', 'رفض طلب OMS')}>
        <div className="space-y-4">
          <TextField
            label={tr('Reason (required)', 'السبب (مطلوب)')}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRejectOpen(false)}>{tr('Cancel', 'إلغاء')}</Button>
            <Button
              loading={rejectMut.isPending}
              disabled={rejectReason.trim().length < CANCEL_REASON_MIN}
              onClick={() => rejectMut.mutate()}
            >{tr('Reject order', 'رفض الطلب')}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={revertOpen} onClose={() => setRevertOpen(false)} title={tr('Revert delivery', 'التراجع عن التسليم')}>
        <div className="space-y-4">
          <p className="text-sm text-text-body">{tr('This moves the order from Delivered back to Shipped and invalidates its COD. A reason is required for audit.', 'ينقل هذا الطلب من «مُسلَّم» إلى «مشحون» ويُبطل الدفع عند الاستلام. السبب مطلوب للتدقيق.')}</p>
          {revertBlockedReason ? (
            <Alert variant="warning" title={tr('Delivery cannot be reverted', 'لا يمكن التراجع عن التسليم')}>
              {revertBlockedReason}
            </Alert>
          ) : null}
          <TextField
            label={tr('Reason (required)', 'السبب (مطلوب)')}
            value={revertReason}
            onChange={(e) => setRevertReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRevertOpen(false)}>{tr('Cancel', 'إلغاء')}</Button>
            <Button
              loading={revertDeliveryMut.isPending}
              disabled={!revertReason.trim() || Boolean(revertBlockedReason)}
              onClick={() => revertDeliveryMut.mutate()}
            >{tr('Revert to shipped', 'التراجع إلى مشحون')}</Button>
          </div>
        </div>
      </Modal>

      <CreateOmsReturnModal
        open={returnOpen}
        onClose={() => setReturnOpen(false)}
        initialOrderId={id}
        onSuccess={() => invalidate()}
      />

      <OmsCarrierCostModal
        open={carrierCostOpen}
        onClose={() => setCarrierCostOpen(false)}
        orderId={id}
        current={order.carrierCost}
        onSuccess={() => {
          invalidate();
          void carrierCostQuery.refetch();
        }}
      />

      {editPlan.mode === 'limited' ? (
        <OmsOrderEditModal
          open={limitedEditOpen}
          onClose={() => setLimitedEditOpen(false)}
          plan={editPlan}
          order={order}
          onSaved={invalidate}
          onEditShippingFee={() => setEditShippingFeeOpen(true)}
        />
      ) : null}
      <OmsEditShippingFeeModal
        open={editShippingFeeOpen}
        onClose={() => setEditShippingFeeOpen(false)}
        orders={order ? [order] : []}
        onSuccess={() => invalidate()}
      />

      <CancelShipmentModal
        open={cancelShipmentOpen}
        order={order}
        onClose={() => setCancelShipmentOpen(false)}
        onSuccess={() => invalidate()}
      />

      <ResumeDeliveryModal
        orderId={resumeOpen ? order.id : null}
        orderNumber={order.orderNumber}
        onClose={() => setResumeOpen(false)}
        onDone={() => invalidate()}
      />

      <ConfirmModal
        open={rollbackOfdOpen}
        title={tr(`Rollback to Out for Delivery (Reship with original carrier)?`, 'التراجع إلى «خرج للتسليم» (إعادة الشحن مع شركة الشحن الأصلية)؟')}
        confirmLabel={tr('Reship & Out for Delivery', 'إعادة الشحن وخرج للتسليم')}
        cancelLabel={tr('Cancel', 'إلغاء')}
        loading={rollbackReturnMut.isPending}
        onClose={() => !rollbackReturnMut.isPending && setRollbackOfdOpen(false)}
        onConfirm={() => rollbackReturnMut.mutate('out_for_delivery')}
      >
        <div className="space-y-2 text-sm">
          <p>{tr('This action reverses the inventory from the Returns quarantine location and initiates a real reshipment with the original shipping provider via API.', 'يعكس هذا الإجراء المخزون من موقع حجر المرتجعات ويبدأ إعادة شحن فعلية مع شركة الشحن الأصلية عبر API.')}</p>
          <p className="text-xs font-semibold text-text-strong">{tr('Crucial safeguard: The order status will NOT advance to Out for Delivery unless the carrier API successfully confirms acceptance.', 'إجراء وقائي مهم: لن تنتقل حالة الطلب إلى «خرج للتسليم» ما لم تؤكد واجهة شركة الشحن القبول بنجاح.')}</p>
        </div>
      </ConfirmModal>

      <ConfirmModal
        open={rollbackReadyOpen}
        title={tr(`Rollback to Ready to Ship?`, 'التراجع إلى «جاهز للشحن»؟')}
        confirmLabel={tr('Rollback to Ready to Ship', 'التراجع إلى «جاهز للشحن»')}
        cancelLabel={tr('Cancel', 'إلغاء')}
        loading={rollbackReturnMut.isPending}
        onClose={() => !rollbackReturnMut.isPending && setRollbackReadyOpen(false)}
        onConfirm={() => rollbackReturnMut.mutate('ready_to_ship')}
      >
        <div className="space-y-2 text-sm">
          <p>{tr('This action reverses the inventory from the Returns quarantine location and resets the order to ', 'يعكس هذا الإجراء المخزون من موقع حجر المرتجعات ويعيد الطلب إلى ')}<strong>{tr('Ready to Ship / Shipping Details', 'جاهز للشحن / تفاصيل الشحن')}</strong>.
          </p>
          <p className="text-xs text-text-muted">{tr('No shipment will be created automatically. You will be able to review addresses, package dimensions, and choose any carrier you prefer.', 'لن تُنشأ أي شحنة تلقائيًا. ستتمكن من مراجعة العناوين وأبعاد الطرد واختيار أي شركة شحن تفضلها.')}</p>
        </div>
      </ConfirmModal>
    </Page>
  );
}
