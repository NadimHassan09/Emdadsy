import { statusLabel } from '../../../../shared/design-system-next/lib/statusMeta';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import type { InboundOrder } from '../../api/inbound';
import { InboundApi } from '../../api/inbound';
import { WorkflowsApi } from '../../api/workflows';
import { Alert, Button, Icon, Page, PageHead, StatusPill } from '@ds5';
import { OrderDocumentsCard } from '../documents/OrderDocumentsCard';
import { OrderStatusPill } from './OrderStatusPill';
import { useToast } from '../ToastProvider';
import { QK } from '../../constants/query-keys';
import { InboundOrderEditWindow } from './WarehouseOrderEditWindow';
import { useAuth } from '../../auth/AuthContext';
import { isReadOnlyRole } from '../../lib/rbac';
import { useResolvedLocations } from '../../hooks/useResolvedLocations';
import {
  inboundAdminPlanIsComplete,
  isAdminExecutionMode,
  normalizeExecutionMode,
} from '../../lib/execution-plan';
import { openInboundInstructionsPdf } from '../../lib/order-instructions-print';
import { invalidateWorkflowTasksInventory } from '../../lib/invalidate-wms-queries';
import { taskDetailHref } from '../../lib/workflow-next-task';
import { tr, isArabicUi } from '../../lib/ui-text';

type Props = { order: InboundOrder };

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

export function AdminInboundOrderSummary({ order }: Props) {
  const toast = useToast();
  const qc = useQueryClient();
  const mode = normalizeExecutionMode(order.executionMode);
  const isAdminMode = isAdminExecutionMode(order.executionMode);
  const hasReceived = order.lines.some((l) => Number(l.receivedQuantity) > 0);
  /** Plan edit / Approve|Release only before warehouse execution starts. */
  const isWaitingApproval =
    order.status === 'draft' || order.status === 'pending_approval';
  const isPlannable = isWaitingApproval;
  const plan = order.executionPlan;
  const [printedAt, setPrintedAt] = useState<string | null>(null);
  // D-151: staff edit the order in any status, always in the same window.
  const { user } = useAuth();
  const canEdit = !isReadOnlyRole(user?.role);
  const [editing, setEditing] = useState(false);

  const planReady = useMemo(
    () => inboundAdminPlanIsComplete(plan, order.lines),
    [order.lines, plan],
  );

  const printStale =
    printedAt != null && plan?.planUpdatedAt != null && plan.planUpdatedAt !== printedAt;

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

  const locationLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const id of locationIds) labels[id] = locationLabel(id, locationById);
    return labels;
  }, [locationIds, locationById]);

  const timeline = useQuery({
    queryKey: QK.workflows.timeline('inbound_order', order.id),
    queryFn: () => WorkflowsApi.getTimeline('inbound_order', order.id, order.companyId),
    enabled: !isWaitingApproval,
  });

  const openTasks = (timeline.data?.tasks ?? []).filter(
    (t) => t.status === 'pending' || t.status === 'assigned' || t.status === 'in_progress',
  );
  const hasOpenReceiving = openTasks.some((t) => t.taskType === 'receiving');
  const hasOpenPutaway = openTasks.some(
    (t) => t.taskType === 'putaway' || t.taskType === 'putaway_quarantine',
  );

  type AdminStageAction =
    | 'approve'
    | 'complete_receiving'
    | 'complete_putaway'
    | 'release';

  const adminStageAction: AdminStageAction | null = useMemo(() => {
    if (order.status === 'completed' || order.status === 'cancelled') return null;
    if (!isAdminMode) {
      return isWaitingApproval ? 'release' : null;
    }
    if (isWaitingApproval) return 'approve';
    if (hasOpenReceiving || (!hasReceived && (order.status === 'in_progress' || order.status === 'confirmed'))) {
      return 'complete_receiving';
    }
    if (hasOpenPutaway || hasReceived) {
      return 'complete_putaway';
    }
    return null;
  }, [
    hasOpenPutaway,
    hasOpenReceiving,
    hasReceived,
    isAdminMode,
    isWaitingApproval,
    order.status,
  ]);

  const stageMut = useMutation({
    mutationFn: async () => {
      if (adminStageAction === 'release') {
        if (!planReady || !plan) throw new Error(tr('Complete the warehouse plan first.', 'أكمل خطة المستودع أولًا.'));
        const stagingByLineId: Record<string, string> = {};
        for (const line of order.lines) {
          stagingByLineId[line.id] = plan.receivingDockId;
        }
        return InboundApi.confirm(
          order.id,
          { warehouseId: plan.warehouseId, stagingByLineId },
          order.companyId,
        );
      }
      if (adminStageAction === 'approve') {
        if (!planReady || !plan) throw new Error(tr('Complete the warehouse plan first.', 'أكمل خطة المستودع أولًا.'));
        return InboundApi.approve(order.id, order.companyId);
      }
      if (adminStageAction === 'complete_receiving') {
        return InboundApi.completeReceiving(order.id, order.companyId);
      }
      if (adminStageAction === 'complete_putaway') {
        return InboundApi.completePutaway(order.id, order.companyId);
      }
      throw new Error(tr('No stage action available.', 'لا يوجد إجراء مرحلة متاح.'));
    },
    onSuccess: () => {
      const messages: Record<AdminStageAction, string> = {
        approve: tr('Order approved. Waiting for receiving.', 'تمت الموافقة على الطلب. بانتظار الاستلام.'),
        complete_receiving: tr('Receiving marked complete.', 'تم تعليم الاستلام كمكتمل.'),
        complete_putaway: tr('Putaway marked complete.', 'تم تعليم التخزين كمكتمل.'),
        release: tr('Released to workers. Tasks are ready.', 'تم الإرسال إلى العمال. المهام جاهزة.'),
      };
      if (adminStageAction) toast.success(messages[adminStageAction]);
      qc.invalidateQueries({ queryKey: [...QK.inboundOrders, order.id] });
      qc.invalidateQueries({ queryKey: QK.inboundOrders });
      invalidateWorkflowTasksInventory(qc, {
        referenceId: order.id,
        referenceType: 'inbound_order',
      });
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
          : adminStageAction === 'release'
            ? tr('Release to workers', 'إرسال إلى العمال')
            : null;

  const statusDisplayLabel =
    order.status === 'pending_approval'
      ? tr('Waiting for Approval', 'بانتظار الموافقة')
      : adminStageAction === 'complete_receiving'
        ? tr('Waiting for Receiving', 'بانتظار الاستلام')
        : adminStageAction === 'complete_putaway'
          ? tr('Waiting for Putaway', 'بانتظار التخزين')
          : null;

  const headStatus = isWaitingApproval ? (
    <StatusPill tone="warning">{order.status === 'pending_approval' ? tr('Waiting for Approval', 'بانتظار الموافقة') : tr('Planned', 'مخطط')}</StatusPill>
  ) : statusDisplayLabel ? (
    <StatusPill tone="warning">{statusDisplayLabel}</StatusPill>
  ) : (
    <OrderStatusPill status={order.status} />
  );
  const stageNeedsPlan = (adminStageAction === 'approve' || adminStageAction === 'release') && !planReady;

  return (
    <Page>
      <InboundOrderEditWindow orderId={editing ? order.id : null} onClose={() => setEditing(false)} />
      <Link to="/orders/inbound" className="ed-back">
        <Icon name="chevron-left" />{tr('All inbound orders', 'جميع طلبات الوارد')}</Link>

      <PageHead
        title={
          <span className="ed-row" style={{ gap: 'var(--ed-space-3)' }}>
            <span className="ed-mono">{order.orderNumber || order.id}</span>
            {headStatus}
          </span>
        }
        subtitle={
          isAdminMode
            ? tr('Review plan, then complete receiving and putaway explicitly.', 'راجع الخطة ثم أكمل الاستلام والتخزين صراحةً.')
            : tr('Complete the plan, then release work to warehouse workers.', 'أكمل الخطة ثم أرسل العمل إلى عمال المستودع.')
        }
        actions={
          <>
            {canEdit ? (
              <Button type="button" icon="pencil" onClick={() => setEditing(true)} data-testid="order-edit">
                {isPlannable && !planReady ? tr('Complete plan', 'إكمال الخطة') : tr('Edit', 'تعديل')}
              </Button>
            ) : null}
            <Button
              type="button"
              icon="printer"
              onClick={() => {
                if (!openInboundInstructionsPdf(order, locationLabels)) {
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
                disabled={stageMut.isPending || stageNeedsPlan}
                title={stageNeedsPlan ? tr('Complete the warehouse plan (dock + putaway) first.', 'أكمل خطة المستودع (الرصيف + التخزين) أولًا.') : undefined}
                onClick={() => stageMut.mutate()}
              >
                {stageCtaLabel}
              </Button>
            ) : null}
          </>
        }
      />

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
            <DetailRow
              label={tr('Number of SKUs', 'عدد المنتجات (SKU)')}
              value={String(new Set(order.lines.map((line) => line.product?.sku || line.productId)).size)}
            />
            <DetailRow label={tr('Expected arrival', 'الوصول المتوقع')} value={formatDate(order.expectedArrivalDate)} />
            <DetailRow label={tr('Created', 'تاريخ الإنشاء')} value={formatDateTime(order.createdAt)} />
            <DetailRow label={tr('Client', 'العميل')} value={order.company?.name ?? '—'} />
            <DetailRow label={tr('Execution', 'التنفيذ')} value={mode === 'admin' ? tr('Admin', 'المسؤول') : tr('Workers', 'العمال')} />
            {order.confirmedAt ? <DetailRow label={tr('Confirmed', 'تاريخ التأكيد')} value={formatDateTime(order.confirmedAt)} /> : null}
            {order.completedAt ? <DetailRow label={tr('Completed', 'تاريخ الاكتمال')} value={formatDateTime(order.completedAt)} /> : null}
            <DetailRow label={tr('Notes', 'ملاحظات')} value={order.notes?.trim() || '—'} preWrap />
          </dl>
        </div>
      </section>

      <section className="ed-card" style={{ overflow: 'hidden' }}>
        <div className="ed-card-head">
          <h2 className="ed-card-title">{tr('Line items', 'بنود الطلب')}</h2>
          <span className="ed-card-action ed-card-sub">
            {order.lines.length} {order.lines.length === 1 ? tr('item', 'عنصر') : tr('items', 'عناصر')}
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
                <th className="ed-right">{tr('Expected', 'المتوقع')}</th>
                <th className="ed-right">{tr('Received', 'المستلم')}</th>
              </tr>
            </thead>
            <tbody>
              {order.lines.map((line) => {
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
                    <td className="ed-right ed-num">{fmtQty(line.expectedQuantity)}</td>
                    <td className="ed-right ed-num ed-cell-main">{fmtQty(line.receivedQuantity)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ed-card" style={{ overflow: 'hidden' }}>
        <div className="ed-card-head">
          <h2 className="ed-card-title">{tr('Warehouse plan', 'خطة المستودع')}</h2>
        </div>
        <div className="ed-card-body">
          <dl className="ed-facts">
            <DetailRow
              label={tr('Receiving dock', 'رصيف الاستلام')}
              value={plan?.receivingDockId ? locationLabel(plan.receivingDockId, locationById) : '—'}
            />
          </dl>
        </div>
        <div className="ed-table-scroll">
          <table className="ed-table">
            <thead>
              <tr>
                <th>{tr('SKU', 'رمز SKU')}</th>
                <th>{tr('Product', 'المنتج')}</th>
                <th>{tr('Putaway', 'التخزين')}</th>
              </tr>
            </thead>
            <tbody>
              {order.lines.map((l) => {
                const pl =
                  plan?.lines.find((x) => x.orderLineId === l.id) ??
                  plan?.lines.find((x) => x.productId === l.productId);
                return (
                  <tr key={l.id}>
                    <td className="ed-mono">{l.product?.sku ?? '—'}</td>
                    <td className="ed-cell-main">{l.product?.name ?? '—'}</td>
                    <td style={{ whiteSpace: 'normal' }}>
                      {(pl?.putaway ?? []).length === 0 ? (
                        <span className="ed-help">—</span>
                      ) : (
                        (pl?.putaway ?? []).map((s, i) => (
                          <div key={i}>
                            {locationLabel(s.locationId, locationById)} × {s.qty}
                          </div>
                        ))
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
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
        referenceType="inbound_order"
        referenceId={order.id}
        companyIdOverride={order.companyId}
        showPanel={false}
      />

      {isPlannable ? (
        <Alert tone="info" title={isAdminMode ? tr('Staged Admin execution', 'تنفيذ المسؤول على مراحل') : tr('After release', 'بعد الإرسال')}>
          {isAdminMode
            ? tr('Approve starts receiving only. Mark receiving complete, then mark putaway complete — each stage separately.', 'الموافقة تبدأ الاستلام فقط. علّم الاستلام كمكتمل ثم التخزين كمكتمل — كل مرحلة على حدة.')
            : tr('Release starts the workflow. Workers complete tasks on /tasks. Do not confirm stages here.', 'الإرسال يبدأ سير العمل. يُكمل العمال المهام في /tasks. لا تؤكد المراحل هنا.')}
        </Alert>
      ) : null}
    </Page>
  );
}
