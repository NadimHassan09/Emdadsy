import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { StatusCards, type StatusCardItem } from '@ds5';
import { OmsApi, type OmsOrderListItem } from '../api/oms';
import { OutboundApi, type BulkIdsResponse } from '../api/outbound';
import { AdminListPageShell } from '../components/AdminListPageShell';
import { DataTable, type Column } from '../components/DataTable';
import { OmsBulkShippingDetailsModal } from '../components/oms/OmsBulkShippingDetailsModal';
import { OmsEditShippingFeeModal } from '../components/oms/OmsEditShippingFeeModal';
import { CancelOrderModal } from '../components/oms/CancelOrderModal';
import { useAuth } from '../auth/AuthContext';
import { useOmsOrderRowActions } from '../components/oms/useOmsOrderRowActions';
import { OmsStageBadge } from '../components/oms/OmsStageBadge';
import { OmsStatusBadge } from '../components/oms/OmsStatusBadge';
import { useToast } from '../components/ToastProvider';
import { isSyrianPound } from '../lib/money';
import { QK } from '../constants/query-keys';
import { useFilters } from '../hooks/useFilters';
import { useManagedFxSnapshot } from '../hooks/useManagedFxSnapshot';
import { runInChunks } from '../lib/chunk-ids';
import {
  batchWaybillTargets,
  canPrintWaybill,
  mergeSkipCounts,
  waybillCutWarning,
  waybillDownloadMessage,
  waybillSkipSummary,
} from '../lib/oms-waybill-selection';
import { isOmsAdminCancellableStatus } from '../lib/oms-order-cancel';
import { RecordFailedAttemptModal } from '../components/oms/RecordFailedAttemptModal';
import { canRecordFailedAttempt } from '../lib/oms-failed-attempt';
import { omsOperationalStageLabel, orderOperationalStage, orderMainStatus } from '../lib/oms-operational-stage';
import { canCompleteDispatch } from '../lib/oms-shipping-actions';
import { useBulkShippingWindowOrders } from '../lib/bulk-shipping-eligibility';
import {
  quoteTotals,
} from '../lib/shipping-compare';

const CHUNK = 100;
// M1-01 (D-127): failed delivery is no longer a status (a failed attempt is a movement entry).
const ISSUE = new Set(['return_pending_receipt', 'cancelled', 'rejected', 'returned']);

function useArabic() {
  return (
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl')
  );
}

function outboundId(order: OmsOrderListItem) {
  return order.outboundOrderId ?? order.linkedOutboundOrder?.id ?? null;
}

function shipmentSent(order: OmsOrderListItem) {
  return Boolean(
    order.trackingNumber?.trim() ||
      order.linkedOutboundOrder?.trackingNumber?.trim() ||
      order.linkedOutboundOrder?.hasCarrierShipment,
  );
}

function summarize(result: { failed?: number; requested?: number }) {
  return result.failed ? `${result.failed} failed` : '';
}

const BATCH_DETAIL_FILTERS = { search: '', orderStatusFilter: '' };

export function OmsBatchDetailPage() {
  const { id = '' } = useParams();
  const isArabic = useArabic();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const canEditShippingFee =
    !user ||
    user?.role === 'super_admin' ||
    user?.role === 'wh_manager' ||
    user?.role === 'admin' ||
    user?.authGroup === 'ADMIN';
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [batchCancelOpen, setBatchCancelOpen] = useState(false);
  const [batchFailedAttemptOpen, setBatchFailedAttemptOpen] = useState(false);
  const [shippingOpen, setShippingOpen] = useState(false);
  const [editShippingFeeOpen, setEditShippingFeeOpen] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueNote, setIssueNote] = useState('');
  // Search and status card stay until "Reset filters" (batch -> order -> back); cached per batch URL.
  const { appliedFilters: batchFilters, applyPatch: applyBatchFilter, resetFilters: resetBatchFilters } =
    useFilters(BATCH_DETAIL_FILTERS);
  const { search, orderStatusFilter } = batchFilters;
  const setSearch = (v: string) => applyBatchFilter({ search: v });
  const setOrderStatusFilter = (v: string) => applyBatchFilter({ orderStatusFilter: v });
  const rowActions = useOmsOrderRowActions({ isArabic, batchId: id });

  const query = useQuery({
    queryKey: QK.omsBatch(id),
    queryFn: () => OmsApi.getBatch(id),
    enabled: Boolean(id),
  });
  const batch = query.data;
  const orders = useMemo(() => (batch?.orders ?? []).map((row) => row.order), [batch]);
  const scoped = useMemo(() => {
    if (!selected.size) return orders;
    return orders.filter((order) => selected.has(order.id));
  }, [orders, selected]);

  const allOrdersList = useMemo(() => batch?.orders ?? [], [batch]);
  const batchStatusTotals = useMemo(() => {
    let pending = 0;
    let processing = 0;
    let ready = 0;
    let shipped = 0;
    let issues = 0;
    for (const row of allOrdersList) {
      if (row.issueNote || ISSUE.has(row.order.status)) {
        issues++;
      } else {
        const main = orderMainStatus(row.order);
        if (
          main === 'waiting_for_confirmation' ||
          main === 'confirmed_waiting_for_admin_approval' ||
          main === 'pending_approval' ||
          main === 'pending'
        ) {
          pending++;
        } else if (main === 'ready_to_ship') {
          ready++;
        } else if (main === 'processing') {
          processing++;
        } else if (main === 'shipped' || main === 'delivered') {
          shipped++;
        }
      }
    }
    return {
      all: allOrdersList.length,
      pending,
      processing,
      ready,
      shipped,
      issues,
    };
  }, [allOrdersList]);

  const batchStatusItems: StatusCardItem[] = useMemo(
    () => [
      { value: '', label: isArabic ? 'كل الطلبات' : 'All orders', count: batchStatusTotals.all, tone: 'neutral', icon: 'grid' },
      { value: 'pending', label: isArabic ? 'قيد الموافقة' : 'Pending approval', count: batchStatusTotals.pending, tone: 'warning', icon: 'hourglass' },
      { value: 'processing', label: isArabic ? 'قيد التجهيز' : 'Processing', count: batchStatusTotals.processing, tone: 'blue', icon: 'package-open' },
      { value: 'ready', label: isArabic ? 'جاهز للشحن' : 'Ready to ship', count: batchStatusTotals.ready, tone: 'teal', icon: 'package-check' },
      { value: 'shipped', label: isArabic ? 'تم الشحن والتسليم' : 'Shipped & Delivered', count: batchStatusTotals.shipped, tone: 'success', icon: 'truck' },
      { value: 'issues', label: isArabic ? 'المشكلات' : 'Issues', count: batchStatusTotals.issues, tone: 'danger', icon: 'alert' },
    ],
    [batchStatusTotals, isArabic],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let source = batch?.orders ?? [];
    if (orderStatusFilter) {
      source = source.filter((row) => {
        if (orderStatusFilter === 'issues') return Boolean(row.issueNote || ISSUE.has(row.order.status));
        const main = orderMainStatus(row.order);
        if (orderStatusFilter === 'pending') {
          return (
            main === 'waiting_for_confirmation' ||
            main === 'confirmed_waiting_for_admin_approval' ||
            main === 'pending_approval' ||
            main === 'pending'
          );
        }
        if (orderStatusFilter === 'processing') {
          return main === 'processing';
        }
        if (orderStatusFilter === 'ready') {
          return main === 'ready_to_ship';
        }
        if (orderStatusFilter === 'shipped') {
          return main === 'shipped' || main === 'delivered';
        }
        return true;
      });
    }
    if (!q) return source;
    return source.filter((row) => {
      const hay = `${row.order.orderNumber} ${row.order.recipientName ?? ''} ${row.order.company?.name ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [batch, search, orderStatusFilter]);

  const waitingConfirm = scoped.filter((order) => order.status === 'waiting_for_confirmation');
  const waitingApproval = scoped.filter(
    (order) =>
      order.status === 'confirmed_waiting_for_admin_approval' ||
      order.status === 'pending_approval' ||
      order.status === 'pending',
  );
  const picking = scoped.filter((order) => {
    const outbound = order.linkedOutboundOrder?.status;
    return (
      order.status === 'processing' &&
      (outbound === 'picking' ||
        outbound === 'draft' ||
        outbound === 'allocated' ||
        outbound === 'pending_approval' ||
        outbound === 'confirmed' ||
        outbound === 'pending_stock')
    );
  });
  const packing = scoped.filter(
    (order) => order.status === 'processing' && order.linkedOutboundOrder?.status === 'packing',
  );
  const shippingDetails = scoped.filter((order) => {
    const outbound = order.linkedOutboundOrder?.status;
    const stage = outbound === 'waiting_for_shipping_method' || outbound === 'waiting_for_shipping_details';
    return stage && !shipmentSent(order);
  });
  // Owner 2026-12-12: a sent order stays in the open Bulk Shipping window for "Confirm Shipping as Complete".
  const shippingWindowIds = useMemo(
    () => (selected.size ? selected : new Set(orders.map((order) => order.id))),
    [selected, orders],
  );
  const shippingWindowOrders = useBulkShippingWindowOrders(shippingOpen, shippingDetails, orders, shippingWindowIds);
  // Confirm shipping only after a real AWB / carrier shipment — never because default manual.
  const shippingConfirm = scoped.filter((order) => {
    const outbound = order.linkedOutboundOrder?.status;
    const stage = outbound === 'waiting_for_shipping_method' || outbound === 'waiting_for_shipping_details';
    return stage && shipmentSent(order);
  });

  const inShippingStage = orders.some((order) => {
    const st = order.linkedOutboundOrder?.status;
    return st === 'waiting_for_shipping_method' || st === 'waiting_for_shipping_details';
  });

  const managedFx = useManagedFxSnapshot();
  const noRate = isArabic ? 'لا يوجد سعر صرف' : 'No exchange rate';
  const shippingAnalysis = useMemo(() => {
    const fx = managedFx;
    const byProvider = new Map<
      string,
      { label: string; count: number; syp: number; usd: number }
    >();
    let assigned = 0;
    let unassigned = 0;
    /** D-182: assigned SYP orders whose carrier price the server left out for this person. */
    let hidden = 0;
    let sypTotal = 0;
    let usdTotal = 0;

    for (const order of orders) {
      const st = order.linkedOutboundOrder?.status;
      const inShip =
        st === 'waiting_for_shipping_method' ||
        st === 'waiting_for_shipping_details' ||
        st === 'ready_to_ship' ||
        Boolean(order.trackingNumber) ||
        Boolean(order.linkedOutboundOrder?.shippingProviderCode);
      if (!inShip) continue;

      const method = order.linkedOutboundOrder?.shippingMethod;
      const providerCode = (order.linkedOutboundOrder?.shippingProviderCode || '').toUpperCase();
      // Soft-assign = carrier + provider from Shipping Details (ignore legacy default manual).
      const isSoftAssigned = method === 'carrier' && Boolean(providerCode);

      if (!isSoftAssigned) {
        if (st === 'waiting_for_shipping_method' || st === 'waiting_for_shipping_details') {
          unassigned++;
        }
        continue;
      }

      const code = providerCode;
      const label = order.shippingCarrierName || order.carrier || code;

      assigned++;
      if (order.shippingFeeHidden) hidden++;
      const price = Number(order.linkedOutboundOrder?.shippingQuotedPrice);
      const currency = (order.linkedOutboundOrder?.shippingQuotedCurrency || 'USD').toUpperCase();
      const bucket = byProvider.get(code) ?? { label, count: 0, syp: 0, usd: 0 };
      bucket.count += 1;
      if (Number.isFinite(price) && price >= 0) {
        if (isSyrianPound(currency)) {
          bucket.syp += price;
          sypTotal += price;
        } else {
          bucket.usd += price;
          usdTotal += price;
        }
      }
      byProvider.set(code, bucket);
    }

    const totalOrders = assigned + unassigned;
    const cards = [...byProvider.entries()]
      .map(([code, v]) => ({
        code,
        label: v.label,
        count: v.count,
        share: totalOrders ? Math.round((v.count / totalOrders) * 100) : 0,
        syp: v.syp,
        usd: v.usd,
      }))
      .sort((a, b) => b.count - a.count);

    const totals = quoteTotals(usdTotal, sypTotal, fx);

    // Visible only in shipping-details stage after soft-assign (monitoring, not controls).
    return {
      fx,
      cards,
      unassigned,
      assigned,
      hidden,
      sypTotal,
      usdTotal,
      totals,
      show: inShippingStage && assigned > 0,
    };
  }, [orders, isArabic, inShippingStage, managedFx]);
  // Client 2026-12-16: only orders whose shipping is confirmed; the server refuses any other step.
  const dispatch = scoped.filter(canCompleteDispatch);
  // M1-01 (D-127): legacy shipped / failed_delivery rows are Out for delivery too.
  const delivery = scoped.filter((order) => canRecordFailedAttempt(order.status));
  const pendingReceipts = scoped.filter((order) => order.status === 'return_pending_receipt');
  const cancellable = scoped.filter(
    (order) => isOmsAdminCancellableStatus(order.status) && order.status !== 'cancelled',
  );
  const cancelShipmentsEligible = scoped.filter(
    (order) => order.status === 'ready_to_ship' && orderOperationalStage(order) === 'shipping_confirmation',
  );
  // M2-07: the selection, or the whole batch when nothing is selected; never a fallback.
  const waybillTargets = batchWaybillTargets(orders, selected);
  const batchHasWaybills = orders.some((order) => canPrintWaybill(order));
  const waybillTargetsBlockedReason = waybillTargets.ids.length
    ? undefined
    : isArabic
      ? `لا توجد بوالص للطلبات المحددة: ${waybillSkipSummary(waybillTargets.skipped, true)}`
      : `No waybills for the selected orders: ${waybillSkipSummary(waybillTargets.skipped, false)}`;

  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: QK.omsBatch(id) }),
      qc.invalidateQueries({ queryKey: QK.omsBatches }),
      qc.invalidateQueries({ queryKey: QK.omsOrders }),
    ]);
  }

  async function run(key: string, work: () => Promise<string | void>) {
    setBusy(key);
    try {
      const note = await work();
      toast.success(note || (isArabic ? 'تم تنفيذ الإجراء على الطلبات المناسبة.' : 'Action applied to the eligible orders.'));
      setSelected(new Set());
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Action failed.');
    } finally {
      setBusy(null);
    }
  }

  async function chunkedOms(
    ids: string[],
    call: (ids: string[]) => Promise<{ failed: number }>,
  ) {
    const parts = await runInChunks(ids, CHUNK, call);
    const failed = parts.reduce((sum, part) => sum + part.failed, 0);
    return failed ? (isArabic ? `بعض الطلبات لم تكتمل (${failed}).` : `${failed} orders could not be updated.`) : undefined;
  }

  /**
   * Runs an outbound bulk action in chunks and, if any outbound order fails,
   * flags the matching OMS orders in this batch with the (truncated) error.
   */
  async function outboundBulk(
    list: OmsOrderListItem[],
    call: (ids: string[]) => Promise<BulkIdsResponse>,
  ): Promise<string | undefined> {
    const outboundToOms = new Map<string, string>();
    for (const order of orders) {
      const ob = outboundId(order);
      if (ob) outboundToOms.set(ob, order.id);
    }
    const ids = list.map(outboundId).filter((value): value is string => Boolean(value));
    const parts = await runInChunks(ids, CHUNK, call);
    const failed = parts.reduce((sum, part) => sum + part.failed, 0);
    const failures = parts.flatMap((part) => part.failures ?? []);
    if (!failures.length) return failed ? summarize({ failed }) : undefined;

    const byNote = new Map<string, Set<string>>();
    for (const failure of failures) {
      const omsId = outboundToOms.get(failure.outboundOrderId);
      if (!omsId) continue;
      const note = (failure.error || (isArabic ? 'فشل الإجراء' : 'Action failed')).slice(0, 200);
      const bucket = byNote.get(note) ?? new Set<string>();
      bucket.add(omsId);
      byNote.set(note, bucket);
    }
    let flagged = 0;
    try {
      for (const [note, omsIds] of byNote) {
        await OmsApi.flagBatchOrders(id, [...omsIds], note);
        flagged += omsIds.size;
      }
    } catch {
      // Flagging is best-effort: the bulk action result itself must still be reported.
    }
    return isArabic
      ? `فشل ${failed || failures.length} طلب${flagged ? ` — تم تعليم ${flagged} كمشكلة في المجموعة` : ''}.`
      : `${failed || failures.length} failed${flagged ? ` — ${flagged} flagged as issues in this batch` : ''}.`;
  }

  const progress = batch && batch.orderCount ? Math.round((batch.completedCount / batch.orderCount) * 100) : 0;
  const stageText =
    batch?.stageKind === 'operational' && batch.stageKey
      ? omsOperationalStageLabel(batch.stageKey, isArabic)
      : batch?.stageKind === 'status' && batch.stageKey
        ? null
        : batch?.stageKind === 'mixed'
          ? isArabic
            ? 'حالات متعددة'
            : 'Mixed statuses'
          : isArabic
            ? 'بدون طلبات'
            : 'Empty';

  const columns: Column<(typeof filtered)[number]>[] = [
    {
      header: (
        <input
          type="checkbox"
          aria-label={isArabic ? 'تحديد الصفحة' : 'Select page'}
          checked={filtered.length > 0 && filtered.every((row) => selected.has(row.order.id))}
          onChange={(event) => {
            const next = new Set(selected);
            for (const row of filtered) {
              if (event.target.checked) next.add(row.order.id);
              else next.delete(row.order.id);
            }
            setSelected(next);
          }}
        />
      ),
      accessor: (row) => (
        <input
          type="checkbox"
          aria-label={row.order.orderNumber}
          checked={selected.has(row.order.id)}
          onChange={(event) => {
            const next = new Set(selected);
            if (event.target.checked) next.add(row.order.id);
            else next.delete(row.order.id);
            setSelected(next);
          }}
          onClick={(event) => event.stopPropagation()}
        />
      ),
    },
    {
      header: isArabic ? 'رقم الطلب' : 'Order',
      accessor: (row) => <span className="font-semibold">{row.order.orderNumber}</span>,
    },
    { header: isArabic ? 'العميل' : 'Customer', accessor: (row) => row.order.recipientName || '—' },
    { header: isArabic ? 'الشركة' : 'Client', accessor: (row) => row.order.company?.name || '—' },
    {
      header: isArabic ? 'حالة الطلب' : 'Order status',
      accessor: (row) => <OmsStatusBadge status={orderMainStatus(row.order)} isArabic={isArabic} />,
    },
    { header: isArabic ? 'المرحلة' : 'Stage', accessor: (row) => <OmsStageBadge order={row.order} isArabic={isArabic} /> },
    {
      header: isArabic ? 'الشحن' : 'Shipping',
      accessor: (row) => row.order.shippingCarrierName || row.order.carrier || '—',
    },
    { header: isArabic ? 'التتبع' : 'Tracking', accessor: (row) => row.order.trackingNumber || '—' },
    {
      header: isArabic ? 'ملاحظة' : 'Issue',
      accessor: (row) => {
        if (row.issueNote) {
          const isProviderCancel = /provider cancelled/i.test(row.issueNote);
          return (
            <div className="max-w-xs space-y-0.5">
              {isProviderCancel ? (
                <div className="text-[11px] font-bold uppercase tracking-wide text-rose-800">
                  {isArabic ? 'ألغتها الناقل' : 'Provider cancelled'}
                </div>
              ) : null}
              <span className="text-rose-700 text-xs leading-snug whitespace-pre-wrap">
                {row.issueNote}
              </span>
            </div>
          );
        }
        if (ISSUE.has(row.order.status)) {
          return <OmsStatusBadge status={row.order.status} isArabic={isArabic} />;
        }
        return '—';
      },
    },
    {
      header: isArabic ? 'الإجراءات' : 'Actions',
      accessor: (row) => rowActions.menu(row.order),
    },
  ];

  const actionCountHint = selected.size
    ? isArabic
      ? 'الإجراءات ستُطبق على المحدد من بين الطلبات المناسبة فقط.'
      : 'Actions apply only to selected orders that are eligible.'
    : isArabic
      ? 'بدون تحديد، الإجراء يشمل كل الطلبات المناسبة داخل المجموعة.'
      : 'With nothing selected, the action includes every eligible order in this batch.';

  return (
    <AdminListPageShell
      icon="fa-layer-group"
      title={batch ? (batch.name ? `${batch.batchNumber} · ${batch.name}` : batch.batchNumber) : isArabic ? 'مجموعة' : 'Batch'}
      subtitle={
        isArabic
          ? 'نفس الطلبات تبقى داخل هذه المجموعة حتى لو تغيرت حالتها أو اختفت من فلتر قائمة الطلبات.'
          : 'These orders stay in this batch even after their status changes and they leave the orders-list filter.'
      }
      isArabic={isArabic}
      navActions={
        <Link to="/oms/batches" className="text-sm font-semibold text-emerald-800">
          {isArabic ? 'العودة إلى المجموعات' : 'Back to batches'}
        </Link>
      }
    >
      {query.isLoading || !batch ? (
        <p className="text-sm text-text-muted">{isArabic ? 'جارٍ التحميل…' : 'Loading…'}</p>
      ) : (
        <>
          <div className="mb-4 grid gap-3 md:grid-cols-5">
            <Metric label={isArabic ? 'الطلبات' : 'Orders'} value={String(batch.orderCount)} />
            <Metric label={isArabic ? 'مكتمل' : 'Completed'} value={String(batch.completedCount)} />
            <Metric label={isArabic ? 'متبقي' : 'Remaining'} value={String(batch.pendingCount)} />
            <Metric label={isArabic ? 'مشكلات' : 'Issues'} value={String(batch.issueCount)} />
            <div className="rounded-xl border border-border-subtle bg-surface px-4 py-3">
              <div className="text-sm text-text-muted">{isArabic ? 'التقدم' : 'Progress'}</div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-emerald-100">
                <div className="h-full bg-emerald-600" style={{ width: `${progress}%` }} />
              </div>
              <div className="mt-1 text-xs">
                {batch.completedCount} / {batch.orderCount} · {progress}%
                {stageText ? ` · ${stageText}` : ''}
              </div>
              {batch.stageKind === 'status' && batch.stageKey ? (
                <div className="mt-2">
                  <OmsStatusBadge status={batch.stageKey} isArabic={isArabic} />
                </div>
              ) : null}
            </div>
          </div>

          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            <Metric label={isArabic ? 'محدد' : 'Selected'} value={String(batch.selectedCount ?? batch.orderCount)} />
            <Metric label={isArabic ? 'تم الالتقاط' : 'Picked'} value={String(batch.pickedCount ?? 0)} />
            <Metric label={isArabic ? 'تمت التعبئة' : 'Packed'} value={String(batch.packedCount ?? 0)} />
            <Metric label={isArabic ? 'جاهز للشحن' : 'Ready'} value={String(batch.readyToShipCount ?? 0)} />
            <Metric label={isArabic ? 'تم الشحن' : 'Shipped'} value={String(batch.shippedCount ?? 0)} />
            <Metric label={isArabic ? 'تم التسليم' : 'Delivered'} value={String(batch.deliveredCount ?? 0)} />
            <Metric label={isArabic ? 'مشكلات' : 'Issues'} value={String(batch.issueCount)} />
          </div>

          <Workflow orders={orders} isArabic={isArabic} />

          {shippingAnalysis.show ? (
            <div className="mb-4 space-y-3">
              <div className="rounded-xl border border-border-subtle bg-surface px-4 py-3">
                <div className="text-sm font-semibold text-text-strong">
                  {isArabic ? 'تحليل الناقلين' : 'Carriers analysis'}
                </div>
                <div className="mt-1 text-[11px] text-text-muted">
                  {isArabic
                    ? 'يظهر بعد تعيين الشركات في تفاصيل الشحن (مراقبة فقط)'
                    : 'Appears after carrier assignment in Shipping Details (monitoring only)'}
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {shippingAnalysis.cards.map((card) => (
                    <div
                      key={card.code}
                      className="rounded-xl border border-border-subtle bg-surface-sunken px-3 py-2.5"
                    >
                      <div className="text-xs font-bold text-text-strong truncate">{card.label}</div>
                      <div className="mt-1 text-lg font-extrabold text-emerald-700">
                        {card.count}{' '}
                        <span className="text-xs font-semibold text-text-muted">
                          ({card.share}%)
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-text-muted space-y-0.5">
                        {card.syp > 0 ? (
                          <div>
                            <bdi>{card.syp.toLocaleString()} SYP</bdi>
                          </div>
                        ) : null}
                        {card.usd > 0 ? <div>${card.usd.toFixed(2)} USD</div> : null}
                        {card.syp <= 0 && card.usd <= 0 ? (
                          <div>{isArabic ? 'بدون تسعيرة محفوظة' : 'No saved quote yet'}</div>
                        ) : null}
                      </div>
                    </div>
                  ))}
                  {shippingAnalysis.unassigned > 0 ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2.5 dark:bg-amber-950/30">
                      <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                        {isArabic ? 'بدون تعيين / محظور' : 'Unassigned / Issues'}
                      </div>
                      <div className="mt-1 text-lg font-extrabold text-amber-800 dark:text-amber-300">
                        {shippingAnalysis.unassigned}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="rounded-xl border border-border-subtle bg-surface px-4 py-3">
                <div className="text-sm font-semibold text-text-strong">
                  {isArabic ? 'تكلفة الشحن للدفعة' : 'Batch shipping cost'}
                </div>
                {shippingAnalysis.hidden > 0 ? (
                  <div className="mt-1 text-[11px] text-text-muted" data-testid="batch-costs-hidden">
                    {isArabic
                      ? `بدون ${shippingAnalysis.hidden} من طلبات الليرة: تكلفتها يراها مدير النظام فقط`
                      : `Without ${shippingAnalysis.hidden} SYP orders: only a super admin sees their cost`}
                  </div>
                ) : null}
                <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                  <div className="rounded-lg bg-surface-sunken px-3 py-2">
                    <div className="text-text-muted">{isArabic ? 'مجموع الليرة' : 'SYP quotes'}</div>
                    <div className="mt-0.5 font-bold tabular-nums">
                      <bdi>{shippingAnalysis.sypTotal.toLocaleString()} SYP</bdi>
                    </div>
                  </div>
                  <div className="rounded-lg bg-surface-sunken px-3 py-2">
                    <div className="text-text-muted">{isArabic ? 'مجموع الدولار' : 'USD quotes'}</div>
                    <div className="mt-0.5 font-bold tabular-nums">
                      ${shippingAnalysis.usdTotal.toFixed(2)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-surface-sunken px-3 py-2">
                    <div className="text-text-muted">{isArabic ? 'الإجمالي (USD)' : 'Total (USD)'}</div>
                    <div className="mt-0.5 font-bold tabular-nums">
                      {shippingAnalysis.totals.usd === null ? noRate : `$${shippingAnalysis.totals.usd.toFixed(2)}`}
                    </div>
                  </div>
                  <div className="rounded-lg bg-surface-sunken px-3 py-2">
                    <div className="text-text-muted">{isArabic ? 'الإجمالي (SYP)' : 'Total (SYP)'}</div>
                    <div className="mt-0.5 font-bold tabular-nums">
                      {shippingAnalysis.totals.syp === null ? noRate : <bdi>{Math.round(shippingAnalysis.totals.syp).toLocaleString()} SYP</bdi>}
                    </div>
                  </div>
                </div>
                <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50/80 px-3 py-2 text-[11px] text-sky-900 dark:bg-sky-950/40 dark:text-sky-100 dark:border-sky-800">
                  <div className="font-semibold">{isArabic ? 'سعر الصرف المستخدم' : 'Exchange rate used'}</div>
                  {shippingAnalysis.totals.newSypPerUsd === null ? (
                    <div className="mt-0.5">{noRate}</div>
                  ) : (
                    <>
                      <div className="mt-0.5" dir="ltr">
                        1 USD = {shippingAnalysis.totals.newSypPerUsd.toLocaleString()} SYP · 1 SYP ={' '}
                        {(1 / shippingAnalysis.totals.newSypPerUsd).toFixed(8)} USD
                      </div>
                      <div className="mt-0.5 text-sky-800/80 dark:text-sky-200/80">
                        {isArabic ? 'المصدر' : 'Source'}: {shippingAnalysis.fx.source} ·{' '}
                        {new Date(shippingAnalysis.fx.timestamp).toLocaleString()}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {(() => {
            if (!orders.length) return null;
            const available = waybillTargets.ids.length;
            const waiting = waybillTargets.skipped.awaiting_carrier_tracking ?? 0;
            const notReady = waybillTargets.skipped.not_ready_to_ship ?? 0;
            return (
              <div className="mb-3 rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs text-text-muted">
                <div>
                  {isArabic
                    ? `بوالص متاحة: ${available} · بانتظار رقم التتبع: ${waiting} · غير جاهزة للشحن: ${notReady}`
                    : `Waybills available: ${available} · Waiting for tracking: ${waiting} · Not ready to ship: ${notReady}`}
                </div>
              </div>
            );
          })()}

          <div className="mb-4 rounded-xl border border-border-subtle bg-surface p-3">
            <div className="mb-2 text-xs text-text-muted">{actionCountHint}</div>
            <div className="flex flex-wrap gap-1.5">
              <Action
                show={waitingConfirm.length > 0}
                busy={busy}
                label={isArabic ? `تأكيد (${waitingConfirm.length})` : `Confirm (${waitingConfirm.length})`}
                onClick={() =>
                  void run('confirm', () => chunkedOms(waitingConfirm.map((order) => order.id), OmsApi.confirmBulk))
                }
              />
              <Action
                show={waitingApproval.length > 0}
                busy={busy}
                label={isArabic ? `موافقة (${waitingApproval.length})` : `Approve (${waitingApproval.length})`}
                onClick={() =>
                  void run('approve', () => chunkedOms(waitingApproval.map((order) => order.id), OmsApi.approveBulk))
                }
              />
              <Action
                show={picking.length > 0}
                busy={busy}
                label={isArabic ? `متابعة إلى التعبئة (${picking.length})` : `Continue to packing (${picking.length})`}
                onClick={() =>
                  void run('picking', () =>
                    outboundBulk(picking, (chunk) => OutboundApi.bulkCompletePicking(chunk)),
                  )
                }
              />
              <Action
                show={packing.length > 0}
                busy={busy}
                label={isArabic ? `متابعة إلى الشحن (${packing.length})` : `Continue to shipping (${packing.length})`}
                onClick={() =>
                  void run('packing', () =>
                    outboundBulk(packing, (chunk) => OutboundApi.bulkCompletePacking(chunk)),
                  )
                }
              />
              <Action
                show={shippingDetails.length > 0}
                busy={busy}
                label={isArabic ? `تفاصيل الشحن (${shippingDetails.length})` : `Shipping details (${shippingDetails.length})`}
                onClick={() => setShippingOpen(true)}
              />
              <Action
                show={shippingConfirm.length > 0}
                busy={busy}
                label={isArabic ? `تأكيد الشحن (${shippingConfirm.length})` : `Confirm shipping (${shippingConfirm.length})`}
                onClick={() =>
                  void run('shipping-confirm', () =>
                    outboundBulk(shippingConfirm, (chunk) => OutboundApi.bulkCompleteShippingDetails(chunk)),
                  )
                }
              />
              <Action
                show={dispatch.length > 0}
                busy={busy}
                label={isArabic ? `خروج للتسليم (${dispatch.length})` : `Out for delivery (${dispatch.length})`}
                onClick={() =>
                  void run('dispatch', () =>
                    outboundBulk(dispatch, (chunk) => OutboundApi.bulkCompleteDispatch(chunk)),
                  )
                }
              />
              <Action
                show={delivery.length > 0}
                busy={busy}
                label={isArabic ? `تم التسليم (${delivery.length})` : `Mark delivered (${delivery.length})`}
                onClick={() =>
                  void run('delivered', () => chunkedOms(delivery.map((order) => order.id), OmsApi.deliveredBulk))
                }
              />
              <Action
                show={delivery.length > 0}
                busy={busy}
                label={
                  isArabic
                    ? `تسجيل محاولة فاشلة (${delivery.length})`
                    : `Record failed attempt (${delivery.length})`
                }
                onClick={() => setBatchFailedAttemptOpen(true)}
              />
              <Action
                show={delivery.length > 0}
                busy={busy}
                label={
                  isArabic
                    ? `مرتجع بانتظار الاستلام (${delivery.length})`
                    : `Return Pending Receipt (${delivery.length})`
                }
                onClick={() =>
                  void run('returned', () =>
                    chunkedOms(delivery.map((order) => order.id), OmsApi.returnedBulk),
                  )
                }
              />
              <Action
                show={pendingReceipts.length > 0}
                busy={busy}
                label={
                  isArabic
                    ? `تأكيد استلام المرتجع (${pendingReceipts.length})`
                    : `Confirm Return Receipt (${pendingReceipts.length})`
                }
                onClick={() =>
                  void run('confirm-receipt', () =>
                    chunkedOms(
                      pendingReceipts.map((order) => order.id),
                      async (chunkIds) => {
                        let failed = 0;
                        await Promise.all(
                          chunkIds.map((id) =>
                            OmsApi.confirmReturnReceipt(id).catch(() => {
                              failed++;
                            }),
                          ),
                        );
                        return { failed };
                      },
                    ),
                  )
                }
              />
              <Action
                show={cancellable.length > 0}
                busy={busy}
                variant="danger"
                label={isArabic ? `إلغاء (${cancellable.length})` : `Cancel (${cancellable.length})`}
                onClick={() => setBatchCancelOpen(true)}
              />
              <Action
                show={cancelShipmentsEligible.length > 0}
                busy={busy}
                variant="danger"
                label={
                  isArabic
                    ? `إلغاء الشحنات (${cancelShipmentsEligible.length})`
                    : `Cancel Shipments (${cancelShipmentsEligible.length})`
                }
                onClick={() =>
                  void run('cancel-shipments', async () => {
                    const results = await OmsApi.cancelShipments(
                      id,
                      cancelShipmentsEligible.map((o) => o.id),
                    );
                    const successful = results.filter(
                      (r) => r.success && r.status !== 'refused' && r.status !== 'unsupported' && r.status !== 'error',
                    ).length;
                    const failed = results.length - successful;
                    return isArabic
                      ? `تم إلغاء ${successful} شحنة بنجاح${failed > 0 ? ` (فشل ${failed})` : ''}.`
                      : `Successfully cancelled ${successful} shipment(s)${failed > 0 ? ` (${failed} failed)` : ''}.`;
                  })
                }
              />
              <Action
                show={batch.orderCount > 0}
                busy={busy}
                variant="secondary"
                label={isArabic ? 'تحميل قائمة الالتقاط' : 'Download Picking List'}
                onClick={() =>
                  void run('picking-pdf', async () => {
                    await OmsApi.downloadBatchInstructionsPdf(id, 'picking');
                  })
                }
              />
              <Action
                show={batch.orderCount > 0}
                busy={busy}
                variant="secondary"
                label={isArabic ? 'تحميل قائمة التعبئة' : 'Download Packing List'}
                onClick={() =>
                  void run('packing-pdf', async () => {
                    await OmsApi.downloadBatchInstructionsPdf(id, 'packing');
                  })
                }
              />
              <Action
                show={batchHasWaybills}
                busy={busy}
                variant="secondary"
                disabled={waybillTargets.ids.length === 0}
                title={waybillTargetsBlockedReason}
                label={
                  isArabic
                    ? `تحميل بوالص الشحن PDF (${waybillTargets.ids.length})`
                    : `Download Waybills PDF (${waybillTargets.ids.length})`
                }
                onClick={() =>
                  void run('labels-download', async () => {
                    const result = await OmsApi.downloadBatchLabels(id, waybillTargets.ids, 'download');
                    const cut = waybillCutWarning(result, isArabic);
                    if (cut) toast.error(cut);
                    return waybillDownloadMessage(
                      { count: result.count, skipped: mergeSkipCounts(waybillTargets.skipped, result.skipped) },
                      isArabic,
                    );
                  })
                }
              />
              <Action
                show={batchHasWaybills}
                busy={busy}
                variant="secondary"
                disabled={waybillTargets.ids.length === 0}
                title={waybillTargetsBlockedReason}
                label={isArabic ? 'طباعة البوالص' : 'Print waybills'}
                onClick={() =>
                  void run('labels-print', async () => {
                    const result = await OmsApi.downloadBatchLabels(id, waybillTargets.ids, 'print');
                    const cut = waybillCutWarning(result, isArabic);
                    if (cut) toast.error(cut);
                    return waybillDownloadMessage(
                      { count: result.count, skipped: mergeSkipCounts(waybillTargets.skipped, result.skipped) },
                      isArabic,
                    );
                  })
                }
              />
              {selected.size > 0 ? (
                <>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => setIssueOpen(true)}
                    className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                  >
                    {isArabic ? `تعليم مشكلة (${selected.size})` : `Flag issue (${selected.size})`}
                  </button>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() =>
                      void run('clear', async () => {
                        await OmsApi.clearBatchFlags(id, [...selected]);
                      })
                    }
                    className="rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                  >
                    {isArabic ? `حل المشكلة (${selected.size})` : `Resolve issue (${selected.size})`}
                  </button>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() =>
                      void run('remove', async () => {
                        await OmsApi.removeBatchOrders(id, [...selected]);
                        return isArabic
                          ? 'أُزيلت الطلبات المحددة من المجموعة. حالاتها لم تتغير.'
                          : 'Selected orders were removed from the batch. Their statuses were not changed.';
                      })
                    }
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 disabled:opacity-50"
                  >
                    {isArabic ? `إزالة من المجموعة (${selected.size})` : `Remove from batch (${selected.size})`}
                  </button>
                  {canEditShippingFee && (
                    <button
                      id="btn-batch-edit-shipping-fee-top"
                      type="button"
                      disabled={!!busy}
                      onClick={() => setEditShippingFeeOpen(true)}
                      className="rounded-lg bg-purple-600 hover:bg-purple-700 active:bg-purple-800 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs focus:outline-none focus:ring-2 focus:ring-purple-400/50 transition-all cursor-pointer disabled:opacity-50"
                    >
                      <i className="fa-solid fa-dollar-sign text-[11px] me-1" aria-hidden="true" />
                      {isArabic ? `تعديل رسوم الشحن (${selected.size})` : `Edit Shipping Fee (${selected.size})`}
                    </button>
                  )}
                </>
              ) : null}
            </div>
          </div>

          <div className="mb-4">
            <StatusCards
              label={isArabic ? 'حالات الطلبات' : 'Order statuses'}
              items={batchStatusItems}
              value={orderStatusFilter}
              onChange={(val) => setOrderStatusFilter(val)}
            />
          </div>

          <div className="mb-3">
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={isArabic ? 'بحث داخل المجموعة' : 'Search inside this batch'}
              className="w-full max-w-md rounded-lg border border-border-subtle px-3 py-2 text-sm"
            />
            <button
              type="button"
              data-testid="reset-filters"
              onClick={resetBatchFilters}
              className="ms-2 rounded-lg border border-border-subtle px-3 py-2 text-sm font-semibold"
            >
              {isArabic ? 'إعادة تعيين الفلاتر' : 'Reset filters'}
            </button>
          </div>

          {selected.size > 0 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border-2 border-primary/40 bg-surface-card p-2.5 shadow-md animate-enter">
              <div className="flex items-center gap-2 px-1 text-sm font-bold text-text-strong">
                <span className="inline-flex h-5 min-w-[1.25rem] px-1.5 items-center justify-center rounded-full bg-primary text-white text-xs font-bold shadow-xs">
                  {selected.size}
                </span>
                <span>
                  {isArabic ? `تم تحديد ${selected.size} طلب` : `${selected.size} selected`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {canEditShippingFee && (
                  <button
                    id="btn-batch-edit-shipping-fee-table"
                    type="button"
                    disabled={!!busy}
                    onClick={() => setEditShippingFeeOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 active:bg-purple-800 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs focus:outline-none focus:ring-2 focus:ring-purple-400/50 transition-all cursor-pointer disabled:opacity-50"
                  >
                    <i className="fa-solid fa-dollar-sign text-[11px]" aria-hidden="true" />
                    <span>{isArabic ? `تعديل رسوم الشحن (${selected.size})` : `Edit Shipping Fee (${selected.size})`}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelected(new Set())}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-text-muted hover:text-text-strong transition-all cursor-pointer"
                >
                  <i className="fa-solid fa-xmark text-[11px]" aria-hidden="true" />
                  <span>{isArabic ? 'إلغاء التحديد' : 'Clear selection'}</span>
                </button>
              </div>
            </div>
          )}

          <DataTable
            columns={columns}
            rows={filtered}
            rowKey={(row) => row.membershipId}
            getRowClassName={(row) =>
              row.issueNote ? 'bg-rose-50/80 dark:bg-rose-950/20 ring-1 ring-inset ring-rose-200' : undefined
            }
            onRowClick={(row) => navigate(`/orders/oms/${row.order.id}`)}
            empty={isArabic ? 'لا توجد طلبات في هذه المجموعة.' : 'This batch has no active orders.'}
          />

          {/* ─── Selected Batch Orders Floating Bulk Action Bar (fixed bottom) ─── */}
          {selected.size > 0 && (
            <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 rounded-2xl bg-surface-card/95 px-5 py-3 shadow-2xl border-2 border-primary/50 backdrop-blur-md animate-enter">
              <div className="flex items-center gap-2 text-sm font-bold text-text-strong">
                <span className="inline-flex h-6 min-w-[1.5rem] px-2 items-center justify-center rounded-full bg-primary text-white text-xs font-bold shadow-xs">
                  {selected.size}
                </span>
                <span className="whitespace-nowrap">
                  {isArabic ? `تم تحديد ${selected.size} طلب` : `${selected.size} selected`}
                </span>
              </div>
              <div className="h-4 w-px bg-border-subtle" />
              {/* Owner 2026-12-12: "Edit shipping fee" lives in the bulk toolbar only (it was shown twice). */}
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                className="text-xs font-medium text-text-muted hover:text-text-strong px-2 py-1 cursor-pointer"
              >
                {isArabic ? 'إلغاء' : 'Clear'}
              </button>
            </div>
          )}
          {rowActions.modals}
          <OmsBulkShippingDetailsModal
            // Owner 2026-12-11: rows removed in the window (✕) leave the selection too.
            onRemoveOrders={(ids) =>
              setSelected((prev) => {
                const next = new Set(prev);
                for (const id of ids) next.delete(id);
                return next;
              })
            }
            open={shippingOpen}
            selectedOrders={shippingWindowOrders}
            isArabic={isArabic}
            onClose={() => {
              setShippingOpen(false);
              // Refresh so soft-saved quotes power analysis cards even without Confirm.
              void refresh();
            }}
            onSuccess={() => {
              setShippingOpen(false);
              void refresh();
            }}
          />
          {issueOpen ? (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
              <form
                className="w-full max-w-md rounded-xl bg-surface p-4 shadow-lg"
                onSubmit={(event) => {
                  event.preventDefault();
                  const note = issueNote.trim();
                  if (!note) return;
                  setIssueOpen(false);
                  void run('flag', async () => {
                    await OmsApi.flagBatchOrders(id, [...selected], note);
                    setIssueNote('');
                    return isArabic ? 'تم حفظ الملاحظة دون تغيير حالة الطلب.' : 'Issue note saved without changing order status.';
                  });
                }}
              >
                <h2 className="text-base font-bold">{isArabic ? 'ملاحظة المشكلة' : 'Issue note'}</h2>
                <textarea
                  value={issueNote}
                  onChange={(event) => setIssueNote(event.target.value)}
                  maxLength={200}
                  className="mt-3 min-h-24 w-full rounded-lg border border-border-subtle px-3 py-2 text-sm"
                  placeholder={isArabic ? 'سبب إبقاء هذه الطلبات دون إيقاف بقية المجموعة' : 'Why these orders should stay aside'}
                />
                <div className="mt-3 flex justify-end gap-2">
                  <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => setIssueOpen(false)}>
                    {isArabic ? 'إلغاء' : 'Cancel'}
                  </button>
                  <button type="submit" className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white">
                    {isArabic ? 'حفظ' : 'Save'}
                  </button>
                </div>
              </form>
            </div>
          ) : null}

          <OmsEditShippingFeeModal
            open={editShippingFeeOpen}
            orders={scoped}
            onClose={() => {
              setEditShippingFeeOpen(false);
              setSelected(new Set());
              void qc.invalidateQueries({ queryKey: QK.omsBatch(id) });
              void qc.invalidateQueries({ queryKey: QK.omsBatches });
              void qc.invalidateQueries({ queryKey: QK.omsOrders });
            }}
            onSuccess={() => {
              void qc.invalidateQueries({ queryKey: QK.omsBatch(id) });
              void qc.invalidateQueries({ queryKey: QK.omsBatches });
              void qc.invalidateQueries({ queryKey: QK.omsOrders });
            }}
            isArabic={isArabic}
          />

          {/* M1-01 (D-127): one optional comment for every order; the status stays Out for delivery. */}
          <RecordFailedAttemptModal
            open={batchFailedAttemptOpen}
            count={delivery.length}
            busy={busy === 'failed'}
            onClose={() => setBatchFailedAttemptOpen(false)}
            onConfirm={(comment) => {
              setBatchFailedAttemptOpen(false);
              void run('failed', () =>
                chunkedOms(delivery.map((order) => order.id), (ids) =>
                  OmsApi.recordFailedAttemptBulk(ids, comment),
                ),
              );
            }}
            isArabic={isArabic}
          />

          {/* Milestone 7 (D-090): a bulk cancel asks for the reason, then "Are you sure?". */}
          <CancelOrderModal
            open={batchCancelOpen}
            orders={cancellable}
            onClose={() => setBatchCancelOpen(false)}
            onSubmit={(reason) =>
              run('cancel', () => chunkedOms(cancellable.map((order) => order.id), (ids) => OmsApi.cancelBulk(ids, reason)))
            }
            onDone={() => setBatchCancelOpen(false)}
            isArabic={isArabic}
          />
        </>
      )}
    </AdminListPageShell>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface px-4 py-3">
      <div className="text-sm text-text-muted">{label}</div>
      <div className="text-2xl font-bold">{value}</div>
    </div>
  );
}

function Action({
  show,
  label,
  busy,
  onClick,
  variant = 'primary',
  disabled = false,
  title,
}: {
  show: boolean;
  label: string;
  busy: string | null;
  onClick: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  title?: string;
}) {
  if (!show) return null;
  const className =
    variant === 'danger'
      ? 'rounded-lg border border-rose-600 bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50'
      : variant === 'secondary'
        ? 'rounded-lg border border-emerald-700 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 disabled:opacity-50'
        : 'rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50';
  return (
    <button type="button" disabled={!!busy || disabled} title={title} onClick={onClick} className={className}>
      {label}
    </button>
  );
}

function Workflow({ orders = [], isArabic }: { orders?: OmsOrderListItem[]; isArabic: boolean }) {
  const counts = {
    confirmation: orders.filter((order) => order.status === 'waiting_for_confirmation').length,
    approval: orders.filter(
      (order) =>
        order.status === 'confirmed_waiting_for_admin_approval' ||
        order.status === 'pending_approval' ||
        order.status === 'pending',
    ).length,
    picking: orders.filter((order) => orderOperationalStage(order) === 'picking').length,
    packing: orders.filter((order) => orderOperationalStage(order) === 'packing').length,
    shipping: orders.filter((order) => {
      const stage = orderOperationalStage(order);
      return stage === 'shipping_details' || stage === 'shipping_confirmation';
    }).length,
    dispatch: orders.filter(
      (order) =>
        order.status === 'ready_to_ship' ||
        order.linkedOutboundOrder?.status === 'ready_to_ship' ||
        order.linkedOutboundOrder?.status === 'packed',
    ).length,
    delivery: orders.filter((order) => canRecordFailedAttempt(order.status)).length,
    delivered: orders.filter((order) => order.status === 'delivered' || order.status === 'completed').length,
  };
  const steps = [
    { key: 'confirmation', label: isArabic ? 'تأكيد' : 'Confirmation', count: counts.confirmation },
    { key: 'approval', label: isArabic ? 'موافقة الإدارة' : 'Admin approval', count: counts.approval },
    { key: 'picking', label: isArabic ? 'التقاط' : 'Picking', count: counts.picking },
    { key: 'packing', label: isArabic ? 'تعبئة' : 'Packing', count: counts.packing },
    { key: 'shipping', label: isArabic ? 'شحن' : 'Shipping', count: counts.shipping },
    { key: 'dispatch', label: isArabic ? 'جاهز للخروج' : 'Ready to dispatch', count: counts.dispatch },
    { key: 'delivery', label: isArabic ? 'خرج للتسليم' : 'Out for delivery', count: counts.delivery },
    { key: 'delivered', label: isArabic ? 'تم التسليم' : 'Delivered', count: counts.delivered },
  ];
  return (
    <div className="mb-4 flex flex-wrap gap-2">
      {steps.map((step) => (
        <div
          key={step.key}
          className={`rounded-full border px-3 py-1 text-xs font-semibold ${
            step.count ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-border-subtle text-text-muted'
          }`}
        >
          {step.label} · {step.count}
        </div>
      ))}
    </div>
  );
}
