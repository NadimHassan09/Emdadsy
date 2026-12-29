import { statusLabel } from '../../../../shared/design-system-next/lib/statusMeta';
import { stripPackedErrorBlock } from '../../lib/safe-error-text';
import { parsePackedShipmentError, shipmentErrorText } from '../shipping/ShipmentErrorActions';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import type { OutboundOrder } from '../../api/outbound';
import { OutboundApi } from '../../api/outbound';
import { ShippingApi } from '../../api/shipping';
import { WorkflowsApi } from '../../api/workflows';
import { Alert, Button, Icon, Page, PageHead, StatusPill } from '@ds5';
import { ConfirmModal } from '../ConfirmModal';
import { OrderDocumentsCard } from '../documents/OrderDocumentsCard';
import { ShippingDetailsStageCard } from './ShippingDetailsStageCard';
import { ShippingMethodStageCard } from './ShippingMethodStageCard';
import { OrderStatusPill } from './OrderStatusPill';
import { useToast } from '../ToastProvider';
import { QK } from '../../constants/query-keys';
import { OutboundOrderEditWindow } from './WarehouseOrderEditWindow';
import { useResolvedLocations } from '../../hooks/useResolvedLocations';
import {
  isAdminExecutionMode,
  normalizeExecutionMode,
  outboundAdminPlanIsComplete,
} from '../../lib/execution-plan';
import { openOutboundInstructionsPdf } from '../../lib/order-instructions-print';
import { useAuth } from '../../auth/AuthContext';
import { canAccessPath, isReadOnlyRole } from '../../lib/rbac';
import { invalidateWorkflowTasksInventory } from '../../lib/invalidate-wms-queries';
import { taskDetailHref } from '../../lib/workflow-next-task';
import { tr, isArabicUi } from '../../lib/ui-text';
import { needsMeasuringIntro } from '../../lib/oms-needs-measuring';

type Props = { order: OutboundOrder };

function fmtQty(s: string | number): string {
  const n = Number(s);
  if (Number.isFinite(n)) return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
  return String(s);
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString();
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
      <dt>{label}</dt>
      <dd style={preWrap ? { whiteSpace: 'pre-wrap' } : undefined}>{value ?? '—'}</dd>
    </div>
  );
}

function productImageSrc(imagePath?: string | null): string | null {
  if (!imagePath?.trim()) return null;
  return `/api/client/media/${imagePath.replace(/^\/+/, '')}`;
}

function locationLabel(
  id: string,
  locationById: Map<string, { fullPath?: string | null; barcode?: string | null }>,
): string {
  const loc = locationById.get(id);
  if (!loc) return id;
  return loc.fullPath?.trim() || id;
}

export function AdminOutboundOrderSummary({ order }: Props) {
  const toast = useToast();
  // M1-06: WMS read-only cannot open OMS pages, so the linked OMS number is plain text.
  const { user } = useAuth();
  const canOpenOms = !user?.role || canAccessPath(user.role, '/orders/oms');
  const qc = useQueryClient();
  const mode = normalizeExecutionMode(order.executionMode);
  const isAdminMode = isAdminExecutionMode(order.executionMode);
  const isPlannable =
    order.status === 'draft' ||
    order.status === 'pending_approval' ||
    order.status === 'allocated';
  const plan = order.executionPlan;
  const requiresPacking = order.requiresPacking !== false;
  const lines = order.lines ?? [];
  const [printedAt, setPrintedAt] = useState<string | null>(null);
  // D-151: staff edit the order in any status, always in the same window.
  const canEdit = !isReadOnlyRole(user?.role);
  const [editing, setEditing] = useState(false);

  const planReady = useMemo(
    () => outboundAdminPlanIsComplete(plan, lines),
    [lines, plan],
  );

  const printStale =
    printedAt != null && plan?.planUpdatedAt != null && plan.planUpdatedAt !== printedAt;

  const locationIds = useMemo(() => {
    const ids: string[] = [];
    if (plan?.packingLocationId) ids.push(plan.packingLocationId);
    if (plan?.dispatchDockId) ids.push(plan.dispatchDockId);
    return ids;
  }, [plan]);

  const { locationById } = useResolvedLocations(locationIds);

  const pickAllocations = useMemo(() => {
    const productById = new Map(
      lines.map((l) => [l.productId, l.product] as const),
    );
    return (order.stockReservations ?? []).map((r) => {
      const product = r.product ?? productById.get(r.productId);
      return {
        id: r.id,
        productName: product?.name ?? '—',
        productSku: product?.sku ?? '—',
        location:
          r.location?.fullPath?.trim() ||
          r.location?.barcode?.trim() ||
          r.locationId,
        lotNumber: r.lot?.lotNumber?.trim() || '—',
        quantity: r.quantity,
      };
    });
  }, [lines, order.stockReservations]);

  const timeline = useQuery({
    queryKey: QK.workflows.timeline('outbound_order', order.id),
    queryFn: () => WorkflowsApi.getTimeline('outbound_order', order.id, order.companyId),
    enabled: !isPlannable,
  });

  type AdminStageAction =
    | 'approve'
    | 'complete_picking'
    | 'complete_packing'
    | 'complete_dispatch'
    | 'release';

  const adminStageAction: AdminStageAction | null = useMemo(() => {
    if (!isAdminMode) {
      return isPlannable ? 'release' : null;
    }
    if (isPlannable) return 'approve';
    if (order.status === 'picking') return 'complete_picking';
    if (order.status === 'packing') return 'complete_packing';
    // Shipping details stage uses ShippingDetailsStageCard (Save / Send / Complete).
    if (order.status === 'ready_to_ship') return 'complete_dispatch';
    return null;
  }, [isAdminMode, isPlannable, order.status]);

  const stageMut = useMutation({
    mutationFn: async () => {
      if (adminStageAction === 'release') {
        if (!planReady || !plan) throw new Error(tr('Complete the warehouse plan first.', 'أكمل خطة المستودع أولًا.'));
        return OutboundApi.confirm(order.id, { warehouseId: plan.warehouseId }, order.companyId);
      }
      if (adminStageAction === 'approve') {
        if (!planReady || !plan) throw new Error(tr('Complete the warehouse plan first.', 'أكمل خطة المستودع أولًا.'));
        return OutboundApi.approve(order.id, order.companyId);
      }
      if (adminStageAction === 'complete_picking') {
        return OutboundApi.completePicking(order.id, order.companyId);
      }
      if (adminStageAction === 'complete_packing') {
        return OutboundApi.completePacking(order.id, order.companyId);
      }
      if (adminStageAction === 'complete_dispatch') {
        return OutboundApi.completeDispatch(order.id, order.companyId);
      }
      throw new Error(tr('No stage action available.', 'لا يوجد إجراء مرحلة متاح.'));
    },
    onSuccess: (updated) => {
      const messages: Record<AdminStageAction, string> = {
        approve: tr('Order approved. Waiting for picking.', 'تمت الموافقة على الطلب. بانتظار الالتقاط.'),
        complete_picking: tr('Picking marked complete.', 'تم تعليم الالتقاط كمكتمل.'),
        complete_packing: tr('Packing marked complete. Waiting for Shipping Details.', 'تم تعليم التغليف كمكتمل. بانتظار تفاصيل الشحن.'),
        complete_dispatch: tr('Dispatch complete. Order shipped.', 'اكتمل الإرسال. تم شحن الطلب.'),
        release: tr('Released to workers. Tasks are ready.', 'تم الإرسال إلى العمال. المهام جاهزة.'),
      };
      if (adminStageAction) toast.success(messages[adminStageAction]);
      // Apply mutation payload immediately so stage CTA/status do not linger on stale cache.
      if (updated?.id) {
        qc.setQueryData([...QK.outboundOrders, updated.id], updated);
      }
      void qc.invalidateQueries({ queryKey: [...QK.outboundOrders, order.id] });
      void qc.invalidateQueries({ queryKey: QK.outboundOrders });
      invalidateWorkflowTasksInventory(qc, {
        referenceId: order.id,
        referenceType: 'outbound_order',
      });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const latestCarrierShipment = order.carrierShipments?.[0] ?? null;
  const carrierMethod = order.shippingMethod === 'carrier';
  const canRetryCarrier =
    carrierMethod &&
    latestCarrierShipment?.status === 'failed' &&
    (order.status === 'waiting_for_shipping_details' ||
      order.status === 'ready_to_ship' ||
      order.status === 'shipped');

  const retryShipmentMut = useMutation({
    mutationFn: () => ShippingApi.retryShipment(order.id),
    onSuccess: () => {
      toast.success(tr('Carrier shipment retry started.', 'بدأت إعادة محاولة شحنة الناقل.'));
      qc.invalidateQueries({ queryKey: [...QK.outboundOrders, order.id] });
      qc.invalidateQueries({ queryKey: QK.outboundOrders });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const stageCtaLabel =
    adminStageAction === 'approve'
      ? tr('Approve', 'موافقة')
      : adminStageAction === 'complete_picking'
        ? tr('Mark Picking as Complete', 'تعليم الالتقاط كمكتمل')
        : adminStageAction === 'complete_packing'
          ? tr('Mark Packing as Complete', 'تعليم التغليف كمكتمل')
          : adminStageAction === 'complete_dispatch'
            ? tr('Mark Dispatch as Complete', 'تعليم الإرسال كمكتمل')
            : adminStageAction === 'release'
              ? tr('Release to workers', 'إرسال إلى العمال')
              : null;

  const [dispatchConfirmOpen, setDispatchConfirmOpen] = useState(false);

  const runStageAction = () => {
    if (adminStageAction === 'complete_dispatch') {
      setDispatchConfirmOpen(true);
      return;
    }
    stageMut.mutate();
  };

  const statusDisplayLabel =
    order.status === 'pending_approval'
      ? tr('Waiting for Approval', 'بانتظار الموافقة')
      : order.status === 'picking'
        ? tr('Waiting for Picking', 'بانتظار الالتقاط')
        : order.status === 'packing'
          ? tr('Waiting for Packing', 'بانتظار التغليف')
          : order.status === 'waiting_for_shipping_method'
            ? tr('Waiting for Shipping Method', 'بانتظار طريقة الشحن')
            : order.status === 'waiting_for_shipping_details'
              ? tr('Waiting for Shipping Details', 'بانتظار تفاصيل الشحن')
              : order.status === 'ready_to_ship'
              ? tr('Waiting for Dispatch', 'بانتظار الإرسال')
              : order.status === 'externally_fulfilled'
                ? tr('Fulfilled outside warehouse', 'نُفذ خارج المستودع')
                : null;

  const openTasks = (timeline.data?.tasks ?? []).filter(
    (t) => t.status === 'pending' || t.status === 'assigned' || t.status === 'in_progress',
  );

  const skuCount = new Set(lines.map((line) => line.product?.sku || line.productId)).size;

  const stageNeedsPlan = (adminStageAction === 'approve' || adminStageAction === 'release') && !planReady;
  // D-139 (owner 2026-12-13): an order with a product that is not fully measured waits at approval.
  const toMeasure = order.needsMeasuring ?? [];
  const stageNeedsMeasuring = (adminStageAction === 'approve' || adminStageAction === 'release') && toMeasure.length > 0;
  const headStatus = isPlannable ? (
    <StatusPill tone="warning">{order.status === 'pending_approval' ? tr('Waiting for Approval', 'بانتظار الموافقة') : tr('Planned', 'مخطط')}</StatusPill>
  ) : statusDisplayLabel ? (
    <StatusPill tone="warning">{statusDisplayLabel}</StatusPill>
  ) : (
    <OrderStatusPill status={order.status} />
  );

  return (
    <Page>
      <OutboundOrderEditWindow
        orderId={editing ? order.id : null}
        onClose={() => setEditing(false)}
        onSaved={() => void qc.invalidateQueries({ queryKey: QK.outboundOrders })}
      />
      <Link to="/orders/outbound" className="ed-back">
        <Icon name="chevron-left" />{tr('All outbound orders', 'جميع طلبات الصادر')}</Link>

      <PageHead
        title={
          <span className="ed-row" style={{ gap: 'var(--ed-space-3)' }}>
            <span className="ed-mono">{order.orderNumber || order.id}</span>
            {headStatus}
          </span>
        }
        subtitle={
          isAdminMode
            ? tr('Review plan, then complete each warehouse stage explicitly.', 'راجع الخطة ثم أكمل كل مرحلة مستودع صراحةً.')
            : tr('Complete the plan, then release work to warehouse workers.', 'أكمل الخطة ثم أرسل العمل إلى عمال المستودع.')
        }
        actions={
          <>
            {canEdit ? (
              <Button type="button" icon="pencil" onClick={() => setEditing(true)} data-testid="order-edit">
                {isPlannable && !planReady && !order.omsOrder ? tr('Complete plan', 'إكمال الخطة') : tr('Edit', 'تعديل')}
              </Button>
            ) : null}
            {/* An outbound made from an OMS order is edited there; only its warehouse plan is set here. */}
            {isPlannable && canEdit && order.omsOrder ? (
              <Link to={`/orders/outbound/${order.id}/edit`} className="ed-btn">
                <Icon name="pencil" />
                {planReady ? tr('Edit plan', 'تعديل الخطة') : tr('Complete plan', 'إكمال الخطة')}
              </Link>
            ) : null}
            <Button
              type="button"
              icon="printer"
              onClick={() => {
                if (!openOutboundInstructionsPdf(order)) {
                  toast.error(tr('Allow pop-ups to print.', 'اسمح بالنوافذ المنبثقة للطباعة.'));
                  return;
                }
                setPrintedAt(plan?.planUpdatedAt ?? new Date().toISOString());
              }}
            >{tr('Print instructions', 'طباعة التعليمات')}</Button>
            {stageCtaLabel ? (
              <Button
                type="button"
                variant="primary"
                icon="check"
                disabled={stageMut.isPending || stageNeedsPlan || stageNeedsMeasuring}
                data-testid="outbound-stage-action"
                title={
                  stageNeedsMeasuring
                    ? tr('Enter the weight and dimensions of every product first.', 'أدخل وزن وأبعاد كل منتج أولًا.')
                    : stageNeedsPlan
                      ? tr('Complete the warehouse plan first.', 'أكمل خطة المستودع أولًا.')
                      : undefined
                }
                onClick={runStageAction}
              >
                {stageCtaLabel}
              </Button>
            ) : null}
          </>
        }
      />

      {toMeasure.length ? (
        <Alert tone="info" title={tr('Waiting for measurements', 'بانتظار القياس')}>
          <p>{needsMeasuringIntro(isArabicUi())}</p>
          <ul className="mt-2 flex flex-wrap gap-2" data-testid="needs-measuring-products">
            {toMeasure.map((sku) => {
              const line = lines.find((l) => l.product?.sku === sku);
              const productId = line?.productId ?? line?.product?.id;
              return (
                <li key={sku}>
                  <Link
                    // Opens the product's edit form at its weight and dimensions (as on the OMS order page).
                    to={productId ? `/products?edit=${encodeURIComponent(productId)}` : `/products/${encodeURIComponent(sku)}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-card px-2 py-1 text-xs font-medium text-text-strong hover:border-primary hover:text-primary"
                  >
                    {line?.product?.name ? <span>{line.product.name}</span> : null}
                    <span className="font-mono text-text-muted">{sku}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Alert>
      ) : null}

      {isPlannable && !planReady ? (
        <Alert tone="warning" title={tr('Warehouse plan incomplete', 'خطة المستودع غير مكتملة')}>{tr('Open Complete plan, then ', 'افتح إكمال الخطة، ثم ')}{isAdminMode ? tr('Approve', 'موافقة') : tr('Release', 'إرسال')}.
        </Alert>
      ) : null}

      {printStale ? (
        <Alert tone="warning" title={tr('Plan changed since last print', 'تغيرت الخطة منذ آخر طباعة')}>{tr('Editing invalidates previous instruction sheets. Print again before physical work.', 'التعديل يُبطل أوراق التعليمات السابقة. اطبع مجددًا قبل العمل الفعلي.')}</Alert>
      ) : null}

      <section className="ed-card">
        <div className="ed-card-head">
          <h2 className="ed-card-title">{tr('Order details', 'تفاصيل الطلب')}</h2>
        </div>
        <div className="ed-card-body">
          <dl className="ed-facts">
            <DetailRow label={tr('Order #', 'رقم الطلب')} value={<span className="ed-mono">{order.orderNumber || order.id}</span>} />
            <DetailRow label={tr('Number of SKUs', 'عدد المنتجات (SKU)')} value={String(skuCount)} />
            <DetailRow label={tr('Required ship date', 'تاريخ الشحن المطلوب')} value={formatDate(order.requiredShipDate)} />
            <DetailRow label={tr('Created', 'تاريخ الإنشاء')} value={formatDateTime(order.createdAt)} />
            <DetailRow label={tr('Client', 'العميل')} value={order.company?.name ?? '—'} />
            <DetailRow
              label={tr('Execution', 'التنفيذ')}
              value={mode === 'admin' ? tr('Admin', 'المسؤول') : tr('Workers', 'العمال')}
            />
            <DetailRow
              label={tr('Shipping method', 'طريقة الشحن')}
              value={carrierMethod ? tr('Carrier', 'ناقل') : tr('Manual', 'يدوي')}
            />
            {carrierMethod ? (
              <DetailRow
                label={tr('Carrier', 'الناقل')}
                value={order.shippingProviderCode?.trim() || order.carrier?.trim() || '—'}
              />
            ) : order.carrier?.trim() ? (
              <DetailRow label={tr('Carrier label', 'ملصق الناقل')} value={order.carrier.trim()} />
            ) : null}
            {order.omsOrder ? (
              <DetailRow
                label={tr('Linked OMS', 'طلب OMS المرتبط')}
                value={
                  canOpenOms ? (
                    <Link
                      to={`/orders/oms/${order.omsOrder.id}`}
                      className="ed-textbtn"
                    >
                      {order.omsOrder.orderNumber}
                    </Link>
                  ) : (
                    <span>{order.omsOrder.orderNumber}</span>
                  )
                }
              />
            ) : null}
            <DetailRow
              label={tr('Packing', 'التغليف')}
              value={requiresPacking ? tr('Required', 'مطلوب') : tr('Skipped', 'متخطى')}
            />
            {order.confirmedAt ? (
              <DetailRow label={tr('Confirmed', 'تاريخ التأكيد')} value={formatDateTime(order.confirmedAt)} />
            ) : null}
            {order.shippedAt ? (
              <DetailRow label={tr('Shipped', 'تاريخ الشحن')} value={formatDateTime(order.shippedAt)} />
            ) : null}
            <DetailRow
              label={tr('Destination', 'الوجهة')}
              value={order.destinationAddress?.trim() || '—'}
             
              preWrap
            />
            <DetailRow
              label={tr('Notes', 'ملاحظات')}
              value={order.notes?.trim() || '—'}
             
              preWrap
            />
          </dl>
        </div>
      </section>

      {order.status === 'waiting_for_shipping_method' ? (
        <>
          {!isAdminMode ? (
            <Alert tone="info" title={tr('Admin handoff — shipping method', 'تسليم للمسؤول — طريقة الشحن')}>{tr('Warehouse workers completed pick/pack. An admin or manager must select Manual or Carrier before shipping details and dispatch can continue.', 'أكمل عمال المستودع الالتقاط/التغليف. يجب أن يختار مسؤول أو مدير «يدوي» أو «ناقل» قبل متابعة تفاصيل الشحن والإرسال.')}</Alert>
          ) : null}
          <ShippingMethodStageCard order={order} />
        </>
      ) : null}

      {order.status === 'waiting_for_shipping_details' ? (
        <ShippingDetailsStageCard order={order} />
      ) : null}

      {carrierMethod && order.status !== 'waiting_for_shipping_details' ? (
        <section className="ed-card">
          <div className="ed-card-head">
            <h2 className="ed-card-title">{tr('Carrier shipment', 'شحنة الناقل')}</h2>
            {canRetryCarrier ? (
              <span className="ed-card-action">
                <Button
                  type="button"
                  size="sm"
                  icon="rotate-ccw"
                  disabled={retryShipmentMut.isPending}
                  onClick={() => retryShipmentMut.mutate()}
                >{tr('Retry', 'إعادة المحاولة')}</Button>
              </span>
            ) : null}
          </div>
          <div className="ed-card-body">
            <dl className="ed-facts">
              <DetailRow
                label={tr('Status', 'الحالة')}
                value={
                  latestCarrierShipment?.status === 'created'
                    ? tr('Created', 'تم الإنشاء')
                    : latestCarrierShipment?.status === 'failed'
                      ? tr('Failed', 'فشلت')
                      : latestCarrierShipment?.status === 'pending'
                        ? tr('Pending', 'قيد الانتظار')
                        : '—'
                }
              />
              <DetailRow
                label={tr('Provider', 'المزوّد')}
                value={latestCarrierShipment?.providerCode ?? order.shippingProviderCode ?? '—'}
              />
              <DetailRow
                label={tr('AWB', 'رقم البوليصة')}
                value={
                  latestCarrierShipment?.externalAwb?.trim() ||
                  order.trackingNumber?.trim() ||
                  '—'
                }
              />
              <DetailRow
                label={tr('Tracking', 'التتبع')}
                value={
                  latestCarrierShipment?.trackingNumber?.trim() ||
                  order.trackingNumber?.trim() ||
                  '—'
                }
              />
              {latestCarrierShipment?.lastErrorSafe &&
              !/^Manually cancelled by admin/i.test(latestCarrierShipment.lastErrorSafe) ? (
                <DetailRow
                  label={tr('Error', 'الخطأ')}
                  value={shipmentErrorText(parsePackedShipmentError(latestCarrierShipment.lastErrorSafe)).problem || stripPackedErrorBlock(latestCarrierShipment.lastErrorSafe)}
                 
                  preWrap
                />
              ) : latestCarrierShipment?.lastErrorSafe &&
                /^Manually cancelled by admin/i.test(latestCarrierShipment.lastErrorSafe) ? (
                <DetailRow
                  label={tr('Note', 'ملاحظة')}
                  value={stripPackedErrorBlock(latestCarrierShipment.lastErrorSafe).replace(/^Manually cancelled by admin:\s*/i, '').trim() || parsePackedShipmentError(latestCarrierShipment.lastErrorSafe)?.message || '—'}
                 
                  preWrap
                />
              ) : null}
            </dl>
          </div>
        </section>
      ) : null}

      <section className="ed-card" style={{ overflow: 'hidden' }}>
        <div className="ed-card-head">
          <h2 className="ed-card-title">{tr('Line items', 'بنود الطلب')}</h2>
          <span className="ed-card-action ed-card-sub">
            {lines.length} {lines.length === 1 ? tr('item', 'عنصر') : tr('items', 'عناصر')}
          </span>
        </div>
        <div className="ed-table-scroll">
          <table className="ed-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{tr('Image', 'الصورة')}</th>
                <th>{tr('Product', 'المنتج')}</th>
                <th>{tr('SKU', 'رمز SKU')}</th>
                <th className="ed-right">{tr('Requested', 'المطلوب')}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => {
                const imageSrc = productImageSrc(line.product?.imagePath);
                return (
                  <tr key={line.id}>
                    <td className="ed-num">{line.lineNumber}</td>
                    <td>
                      <span className="ed-avatar" aria-hidden="true" style={{ borderRadius: 'var(--ed-radius-md)' }}>
                        {imageSrc ? <img src={imageSrc} alt="" /> : <Icon name="package" />}
                      </span>
                    </td>
                    <td className="ed-cell-main">{line.product?.name ?? '—'}</td>
                    <td className="ed-mono">{line.product?.sku ?? '—'}</td>
                    <td className="ed-right ed-num ed-cell-main">{fmtQty(line.requestedQuantity)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ed-card" style={{ overflow: 'hidden' }}>
        <div className="ed-card-head">
          <h2 className="ed-card-title">{tr('Pick allocation', 'تخصيص الالتقاط')}</h2>
          <span className="ed-card-action ed-card-sub">
            {pickAllocations.length} {pickAllocations.length === 1 ? tr('slice', 'حصة') : tr('slices', 'حصص')}
          </span>
        </div>
        {pickAllocations.length === 0 ? (
          <div className="ed-card-body">
            <p className="ed-help">{tr('No system pick allocation yet. Stock is reserved when the order is created (or after allocate).', 'لا يوجد تخصيص التقاط من النظام بعد. يُحجز المخزون عند إنشاء الطلب (أو بعد التخصيص).')}</p>
          </div>
        ) : (
          <div className="ed-table-scroll">
            <table className="ed-table">
              <thead>
                <tr>
                  <th>{tr('Product', 'المنتج')}</th>
                  <th>{tr('Location', 'الموقع')}</th>
                  <th>{tr('Lot', 'الدفعة')}</th>
                  <th className="ed-right">{tr('Qty to pick', 'الكمية المطلوب التقاطها')}</th>
                </tr>
              </thead>
              <tbody>
                {pickAllocations.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <span className="ed-cell-stack">
                        <span className="ed-cell-main">{row.productName}</span>
                        <span className="ed-cell-sub ed-mono">{row.productSku}</span>
                      </span>
                    </td>
                    <td>{row.location}</td>
                    <td className="ed-mono">{row.lotNumber}</td>
                    <td className="ed-right ed-num ed-cell-main">{fmtQty(row.quantity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="ed-card">
        <div className="ed-card-head">
          <h2 className="ed-card-title">{tr('Warehouse plan', 'خطة المستودع')}</h2>
        </div>
        <div className="ed-card-body">
          <dl className="ed-facts">
            <DetailRow
              label={tr('Packing', 'التغليف')}
              value={plan?.requiresPacking !== false && requiresPacking ? tr('Required', 'مطلوب') : tr('Skipped', 'متخطى')}
            />
            <DetailRow
              label={tr('Packing location', 'موقع التغليف')}
              value={plan?.packingLocationId ? locationLabel(plan.packingLocationId, locationById) : '—'}
            />
            <DetailRow
              label={tr('Dispatch dock', 'رصيف الإرسال')}
              value={plan?.dispatchDockId ? locationLabel(plan.dispatchDockId, locationById) : '—'}
            />
          </dl>
        </div>
      </section>

      {!isPlannable && openTasks.length > 0 ? (
        <section className="ed-card">
          <div className="ed-card-head">
            <div>
              <h2 className="ed-card-title">{tr('Open warehouse tasks', 'مهام المستودع المفتوحة')}</h2>
              <p className="ed-card-sub">
                {isAdminMode
                  ? tr('Stage actions above complete the current open task.', 'إجراءات المرحلة أعلاه تُكمل المهمة المفتوحة الحالية.')
                  : tr('Monitor only — Workers execute on the Tasks page.', 'للمراقبة فقط — ينفذ العمال من صفحة المهام.')}
              </p>
            </div>
          </div>
          <div className="ed-card-body">
            <ul className="ed-rows">
              {openTasks.map((t) => (
                <li key={t.id}>
                  <Link to={taskDetailHref(t.id, order.companyId)} className="ed-textbtn">
                    {(isArabicUi() ? ({ receiving: 'الاستلام', putaway: 'التخزين', putaway_quarantine: 'التخزين (الحجر)', pick: 'الالتقاط', pack: 'التغليف', dispatch: 'الإرسال', routing: 'التوجيه', shipping_details: 'تفاصيل الشحن' } as Record<string, string>)[t.taskType] : null) ?? t.taskType} · {isArabicUi() ? statusLabel(t.status, true) : t.status}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      <OrderDocumentsCard
        referenceType="outbound_order"
        referenceId={order.id}
        companyIdOverride={order.companyId}
        showPanel={false}
      />

      {isPlannable ? (
        <Alert tone="info" title={isAdminMode ? tr('Staged Admin execution', 'تنفيذ المسؤول على مراحل') : tr('After release', 'بعد الإرسال')}>
          {isAdminMode
            ? tr('Approve starts picking only. Mark each stage complete after physical work. Dispatch complete sets OMS to Shipped.', 'الموافقة تبدأ الالتقاط فقط. علّم كل مرحلة كمكتملة بعد العمل الفعلي. اكتمال الإرسال يجعل طلب OMS «مشحونًا».')
            : tr('Release starts the workflow. Workers complete tasks on /tasks. Do not confirm stages here.', 'الإرسال يبدأ سير العمل. يُكمل العمال المهام في /tasks. لا تؤكد المراحل هنا.')}
        </Alert>
      ) : null}

      <ConfirmModal
        open={dispatchConfirmOpen}
        title={tr('Mark Dispatch as Complete?', 'تعليم الإرسال كمكتمل؟')}
        confirmLabel={tr('Mark Dispatch as Complete', 'تعليم الإرسال كمكتمل')}
        loading={stageMut.isPending}
        onClose={() => !stageMut.isPending && setDispatchConfirmOpen(false)}
        onConfirm={() => {
          stageMut.mutate(undefined, {
            onSettled: () => setDispatchConfirmOpen(false),
          });
        }}
      >{tr('This will mark the outbound order as dispatched and update the linked OMS order to Shipped.', 'سيؤدي هذا إلى تعليم طلب الصادر كمُرسل وتحديث طلب OMS المرتبط إلى «مشحون».')}</ConfirmModal>
    </Page>
  );
}
