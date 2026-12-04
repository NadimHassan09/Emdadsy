import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Alert, Badge, ListPageHeader } from '@ds';
import {
  CycleCountApi,
  type CycleCountLine,
  type CycleCountVariance,
  type VarianceReasonCode,
} from '../../api/cycle-count';
import { WorkersApi } from '../../api/workers';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../../components/Button';
import { ConfirmModal } from '../../components/ConfirmModal';
import { Column, DataTable } from '../../components/DataTable';
import { SelectField } from '../../components/SelectField';
import { StatusBadge } from '../../components/StatusBadge';
import { TextField } from '../../components/TextField';
import { useToast } from '../../components/ToastProvider';
import { QK } from '../../constants/query-keys';
import { canExecuteCycleCount, isOperatorRole } from '../../lib/rbac';

const REASON_LABELS: Record<VarianceReasonCode, { en: string; ar: string }> = {
  damaged: { en: 'Damaged', ar: 'تالف' },
  lost: { en: 'Lost', ar: 'مفقود' },
  misplaced: { en: 'Misplaced', ar: 'في موقع خاطئ' },
  theft_suspected: { en: 'Theft suspected', ar: 'اشتباه سرقة' },
  counting_mistake: { en: 'Counting mistake', ar: 'خطأ في العد' },
  operational_correction: { en: 'Operational correction', ar: 'تصحيح تشغيلي' },
  unknown: { en: 'Unknown', ar: 'غير معروف' },
};

export function CycleCountDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const isOperator = isOperatorRole(user?.role);
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);

  const [reviewTarget, setReviewTarget] = useState<CycleCountVariance | null>(null);
  const [reviewAction, setReviewAction] = useState<'approve' | 'reject'>('approve');
  const [reviewReason, setReviewReason] = useState<VarianceReasonCode>('unknown');
  const [reviewNotes, setReviewNotes] = useState('');

  const [countLineTarget, setCountLineTarget] = useState<CycleCountLine | null>(null);
  const [countQty, setCountQty] = useState('');
  const [countNotes, setCountNotes] = useState('');

  const [assignOpen, setAssignOpen] = useState(false);
  const [selectedWorkerId, setSelectedWorkerId] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const detail = useQuery({
    queryKey: QK.cycleCount.detail(id),
    queryFn: () => CycleCountApi.getCount(id),
    enabled: !!id,
  });

  // If a warehouse operator opens /cycle-count/:id (e.g. from a notification), send them
  // straight to the mobile-friendly execution page where they can enter/edit quantities & confirm.
  useEffect(() => {
    if (!isOperator || !id || !detail.data) return;
    if (detail.data.status === 'scheduled' || detail.data.status === 'in_progress') {
      navigate(`/cycle-count/${id}/execute`, { replace: true });
    }
  }, [isOperator, id, detail.data?.status, navigate]);

  const variances = useQuery({
    queryKey: QK.cycleCount.variances(id),
    queryFn: () => CycleCountApi.listCountVariances(id),
    enabled: !!id,
  });

  const reasonCodes = useQuery({
    queryKey: QK.cycleCount.reasonCodes,
    queryFn: () => CycleCountApi.listReasonCodes(),
    staleTime: 60 * 60_000,
  });

  const count = detail.data;

  const workersQuery = useQuery({
    queryKey: [...QK.workers.all, count?.warehouseId, count?.companyId],
    queryFn: () =>
      WorkersApi.list({
        warehouseId: count?.warehouseId,
        companyId: count?.companyId,
      }),
    enabled: assignOpen && !!count?.warehouseId,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: QK.cycleCount.detail(id) });
    qc.invalidateQueries({ queryKey: QK.cycleCount.variances(id) });
    qc.invalidateQueries({ queryKey: QK.cycleCount.all });
  };

  const assignMut = useMutation({
    mutationFn: () => CycleCountApi.assignCount(id, selectedWorkerId || null),
    onSuccess: () => {
      toast.success(
        t(
          'Employee assigned and notified. They can now count and confirm.',
          'تم تعيين الموظف وإشعاره. يمكنه الآن البدء بالعد والتأكيد.',
        ),
      );
      setAssignOpen(false);
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const countLineMut = useMutation({
    mutationFn: () =>
      CycleCountApi.submitAdminLineCount(
        id,
        countLineTarget!.id,
        countQty.trim(),
        countNotes.trim() || undefined,
      ),
    onSuccess: () => {
      toast.success(
        t('Line count saved. You can still edit it until confirmed.', 'تم حفظ الكمية. يمكنك تعديلها حتى التأكيد.'),
      );
      setCountLineTarget(null);
      setCountQty('');
      setCountNotes('');
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const skipLineMut = useMutation({
    mutationFn: (lineId: string) => CycleCountApi.skipAdminLine(id, lineId),
    onSuccess: () => {
      toast.success(t('Line skipped.', 'تم تخطي البند.'));
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cancelMut = useMutation({
    mutationFn: () => CycleCountApi.cancel(id),
    onSuccess: () => {
      toast.success(t('Cycle count cancelled.', 'أُلغي الجرد.'));
      setCancelOpen(false);
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const confirmMut = useMutation({
    mutationFn: () => CycleCountApi.confirmCount(id),
    onSuccess: (res) => {
      setConfirmOpen(false);
      toast.success(
        res.variancesPosted && res.variancesPosted > 0
          ? t(
              `Cycle count confirmed — ${res.variancesPosted} location(s) synced to stock.`,
              `تم تأكيد الجرد ومزامنة المخزون في ${res.variancesPosted} موقع.`,
            )
          : t('Cycle count confirmed and completed.', 'تم تأكيد وإكمال الجرد.'),
      );
      invalidate();
      qc.invalidateQueries({ queryKey: QK.inventoryStock });
      qc.invalidateQueries({ queryKey: QK.ledger });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const reviewMut = useMutation({
    mutationFn: () =>
      CycleCountApi.reviewVariance(reviewTarget!.id, {
        action: reviewAction,
        reasonCode: reviewReason,
        reviewNotes: reviewNotes.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success(t('Variance updated.', 'تم تحديث الفرق.'));
      setReviewTarget(null);
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const busy =
    assignMut.isPending ||
    countLineMut.isPending ||
    skipLineMut.isPending ||
    cancelMut.isPending ||
    confirmMut.isPending;

  const canExecute =
    canExecuteCycleCount(user) &&
    count &&
    (count.status === 'scheduled' || count.status === 'in_progress');

  const isClosed = count?.status === 'completed' || count?.status === 'cancelled';
  const pendingLinesCount = useMemo(
    () => (count?.lines ?? []).filter((l) => l.status === 'pending').length,
    [count?.lines],
  );

  const lineCols: Column<CycleCountLine>[] = useMemo(() => {
    const cols: Column<CycleCountLine>[] = [
      { header: t('Product', 'المنتج'), accessor: (l) => l.product.name, width: '160px' },
      {
        header: t('SKU', 'SKU'),
        accessor: (l) => <span className="font-mono text-xs">{l.product.sku}</span>,
        width: '100px',
      },
      {
        header: t('Lot', 'الدفعة'),
        accessor: (l) =>
          l.lot ? (
            <Badge tone="info" size="xs">
              {l.lot.lotNumber}
            </Badge>
          ) : (
            <span className="text-xs text-text-faint">—</span>
          ),
        width: '120px',
      },
      {
        header: t('Location / Shelf', 'الموقع / الرف'),
        accessor: (l) => (
          <span className="font-mono text-[11px]" title={l.location.fullPath}>
            {l.location.fullPath}
          </span>
        ),
        width: '170px',
      },
      {
        header: t('Expected', 'المتوقع'),
        accessor: (l) => (
          <span className="font-mono text-xs">{Number(l.expectedQuantity).toLocaleString()}</span>
        ),
        width: '88px',
        className: 'text-right',
      },
      {
        header: t('Actual', 'الفعلي'),
        accessor: (l) =>
          l.actualQuantity != null ? (
            <span className="font-mono text-xs">{Number(l.actualQuantity).toLocaleString()}</span>
          ) : (
            '—'
          ),
        width: '88px',
        className: 'text-right',
      },
      {
        header: t('Variance', 'الفرق'),
        accessor: (l) => {
          if (l.discrepancyQuantity == null) return '—';
          const n = Number(l.discrepancyQuantity);
          return (
            <span className={`font-mono text-xs ${n !== 0 ? 'font-semibold text-status-warning-fg' : ''}`}>
              {n > 0 ? '+' : ''}
              {n.toLocaleString()}
            </span>
          );
        },
        width: '80px',
        className: 'text-right',
      },
      {
        header: t('Line status', 'حالة البند'),
        accessor: (l) => <StatusBadge status={l.status} />,
        width: '100px',
      },
    ];

    if (
      !isOperator &&
      (count?.status === 'scheduled' || count?.status === 'in_progress')
    ) {
      cols.push({
        header: t('Actions', 'إجراء'),
        accessor: (l) => {
          const alreadyCounted = l.status === 'counted';
          return (
            <div className="flex gap-1">
              <Button
                variant={alreadyCounted ? 'secondary' : 'primary'}
                className="!px-2 !py-1 text-xs"
                disabled={busy}
                onClick={(e) => {
                  e.stopPropagation();
                  setCountLineTarget(l);
                  setCountQty(
                    l.actualQuantity != null
                      ? String(Number(l.actualQuantity))
                      : String(Number(l.expectedQuantity)),
                  );
                  setCountNotes(l.countNotes ?? '');
                }}
              >
                {alreadyCounted ? t('Edit', 'تعديل') : t('Count', 'عد')}
              </Button>
              {l.status === 'pending' ? (
                <Button
                  variant="ghost"
                  className="!px-2 !py-1 text-xs"
                  disabled={busy}
                  onClick={(e) => {
                    e.stopPropagation();
                    skipLineMut.mutate(l.id);
                  }}
                >
                  {t('Skip', 'تخطي')}
                </Button>
              ) : null}
            </div>
          );
        },
        width: '140px',
      });
    }

    return cols;
  }, [isArabic, isOperator, count?.status, busy]);

  const varianceCols: Column<CycleCountVariance>[] = useMemo(
    () => [
      {
        header: t('Product', 'المنتج'),
        accessor: (v) => v.product.sku,
        width: '100px',
      },
      {
        header: t('Location', 'الموقع'),
        accessor: (v) => v.location.fullPath,
        width: '160px',
      },
      {
        header: t('Variance', 'الفرق'),
        accessor: (v) => {
          const n = Number(v.discrepancyQuantity);
          return (
            <span className="font-mono text-xs font-semibold text-status-warning-fg">
              {n > 0 ? '+' : ''}
              {n.toLocaleString()}
            </span>
          );
        },
        width: '80px',
        className: 'text-right',
      },
      {
        header: t('Status', 'الحالة'),
        accessor: (v) => <StatusBadge status={v.status} />,
        width: '120px',
      },
      {
        header: t('Reason', 'السبب'),
        accessor: (v) =>
          v.reasonCode ? (isArabic ? REASON_LABELS[v.reasonCode].ar : REASON_LABELS[v.reasonCode].en) : '—',
        width: '140px',
      },
      {
        header: t('Actions', 'إجراء'),
        accessor: (v) =>
          v.status === 'pending_review' && !isOperator ? (
            <div className="flex gap-1">
              <Button
                variant="secondary"
                className="!px-2 !py-1 text-xs"
                onClick={(e) => {
                  e.stopPropagation();
                  setReviewTarget(v);
                  setReviewAction('approve');
                  setReviewReason('unknown');
                  setReviewNotes('');
                }}
              >
                {t('Approve', 'موافقة')}
              </Button>
              <Button
                variant="ghost"
                className="!px-2 !py-1 text-xs"
                onClick={(e) => {
                  e.stopPropagation();
                  setReviewTarget(v);
                  setReviewAction('reject');
                  setReviewReason('counting_mistake');
                  setReviewNotes('');
                }}
              >
                {t('Reject', 'رفض')}
              </Button>
            </div>
          ) : (
            '—'
          ),
        width: '160px',
      },
    ],
    [isArabic, isOperator],
  );

  const submitAdminCount = () => {
    if (!countLineTarget) return;
    const trimmed = countQty.trim();
    const num = Number(trimmed);
    if (trimmed === '' || !Number.isFinite(num) || num < 0) {
      toast.error(t('Enter a valid non-negative quantity.', 'أدخل كمية صحيحة (0 أو أكثر).'));
      return;
    }
    countLineMut.mutate();
  };

  if (detail.isLoading) {
    return (
      <div className="space-y-5 animate-enter">
        <Link
          to="/cycle-count"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-text-muted transition-colors hover:text-text-strong"
        >
          <i className="fa-solid fa-arrow-left rtl:rotate-180 text-xs" aria-hidden="true" />
          {t('Back to cycle counts', 'العودة إلى الجرد')}
        </Link>
        <p className="text-sm text-text-muted">{t('Loading…', 'جاري التحميل…')}</p>
      </div>
    );
  }

  if (detail.isError || !count) {
    return (
      <div className="space-y-5 animate-enter">
        <Link
          to="/cycle-count"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-text-muted transition-colors hover:text-text-strong"
        >
          <i className="fa-solid fa-arrow-left rtl:rotate-180 text-xs" aria-hidden="true" />
          {t('Back to cycle counts', 'العودة إلى الجرد')}
        </Link>
        <Alert
          variant="error"
          title={t('Could not load cycle count.', 'تعذر تحميل الجرد.')}
          description={detail.isError ? (detail.error as Error)?.message : t('Cycle count not found.', 'الجرد غير موجود.')}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-enter">
      <Link
        to="/cycle-count"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-text-muted transition-colors hover:text-text-strong"
      >
        <i className="fa-solid fa-arrow-left rtl:rotate-180 text-xs" aria-hidden="true" />
        {t('Back to cycle counts', 'العودة إلى الجرد')}
      </Link>

      <ListPageHeader
        icon="fa-clipboard-list"
        title={t('Cycle count', 'الجرد الدوري')}
        subtitle={`${count.warehouse.code} · ${count.company.name}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {canExecute ? (
              <Link to={`/cycle-count/${id}/execute`}>
                <Button variant="secondary">{t('Open count screen', 'فتح شاشة العد')}</Button>
              </Link>
            ) : null}
            {!isOperator && !isClosed ? (
              <Button
                variant={count.assignedWorker ? 'secondary' : 'primary'}
                disabled={busy}
                onClick={() => {
                  setSelectedWorkerId(count.assignedWorker?.id ?? '');
                  setAssignOpen(true);
                }}
              >
                {count.assignedWorker
                  ? t('Reassign employee', 'تغيير الموظف')
                  : t('Assign employee', 'تعيين موظف')}
              </Button>
            ) : null}
            {!isOperator &&
            (count.status === 'scheduled' ||
              count.status === 'in_progress' ||
              count.status === 'pending_review') ? (
              <Button
                variant="primary"
                onClick={() => setConfirmOpen(true)}
                disabled={busy || pendingLinesCount > 0}
                loading={confirmMut.isPending}
              >
                {t('Confirm & update stock', 'تأكيد وتحديث المخزون')}
              </Button>
            ) : null}
            {!isOperator && !isClosed ? (
              <Button variant="ghost" onClick={() => setCancelOpen(true)} disabled={busy}>
                {t('Cancel', 'إلغاء')}
              </Button>
            ) : null}
          </div>
        }
      />

      {!isOperator &&
      (count.status === 'scheduled' || count.status === 'in_progress') &&
      pendingLinesCount > 0 ? (
        <Alert
          variant="info"
          title={t(
            `${pendingLinesCount} lot/location line(s) remaining to count`,
            `متبقي ${pendingLinesCount} بند (دفعة/موقع) للعد`,
          )}
          description={t(
            'Assign an employee to count on the floor, or enter/edit actual quantities per lot & shelf below. Quantities stay editable until confirmed.',
            'عيّن موظفاً لتنفيذ الجرد، أو أدخل وعدّل الكميات الفعلية لكل دفعة ورف أدناه. تبقى الكميات قابلة للتعديل حتى التأكيد.',
          )}
        />
      ) : null}

      {!isOperator &&
      (count.status === 'in_progress' || count.status === 'pending_review') &&
      pendingLinesCount === 0 ? (
        <Alert
          variant="info"
          title={t('Ready to confirm', 'جاهز للتأكيد')}
          description={t(
            'All locations are counted. You can still edit any line quantity, or click "Confirm & update stock" to sync stock immediately.',
            'تم عدّ جميع المواقع. يمكنك تعديل أي كمية بعد، أو اضغط "تأكيد وتحديث المخزون" لمزامنة المخزون فوراً.',
          )}
        />
      ) : null}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        <div className="rounded-lg border border-border bg-surface-card p-3">
          <div className="text-[11px] uppercase text-text-muted">{t('Status', 'الحالة')}</div>
          <div className="mt-1">
            <StatusBadge status={count.status} />
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface-card p-3">
          <div className="text-[11px] uppercase text-text-muted">{t('Lines', 'البنود')}</div>
          <div className="mt-1 font-mono text-lg">{count.lines.length}</div>
        </div>
        <div className="rounded-lg border border-border bg-surface-card p-3">
          <div className="text-[11px] uppercase text-text-muted">{t('Assigned', 'المكلف')}</div>
          <div className="mt-1 text-sm">{count.assignedWorker?.displayName ?? '—'}</div>
        </div>
        <div className="rounded-lg border border-border bg-surface-card p-3">
          <div className="text-[11px] uppercase text-text-muted">{t('Snapshot', 'اللقطة')}</div>
          <div className="mt-1 text-sm">
            {count.snapshotAt ? new Date(count.snapshotAt).toLocaleString() : '—'}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface-card p-3">
          <div className="text-[11px] uppercase text-text-muted">{t('Interval', 'الفترة')}</div>
          <div className="mt-1 text-sm">
            {count.schedule?.intervalDays ? `${count.schedule.intervalDays}d` : '—'}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface-card p-3">
          <div className="text-[11px] uppercase text-text-muted">{t('Blind count', 'جرد أعمى')}</div>
          <div className="mt-1 text-sm">{count.blindCount ? t('Yes', 'نعم') : t('No', 'لا')}</div>
        </div>
      </div>

      {(variances.data?.length ?? 0) > 0 ? (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold text-text-strong">
            {t('Variances', 'الفروقات')} ({variances.data?.length})
          </h2>
          <DataTable<CycleCountVariance>
            columns={varianceCols}
            rows={variances.data ?? []}
            loading={variances.isLoading}
            rowKey={(v) => v.id}
          />
        </section>
      ) : null}

      <section>
        <h2 className="mb-2 text-sm font-semibold text-text-strong">{t('Count lines', 'بنود الجرد')}</h2>
        <DataTable<CycleCountLine>
          columns={lineCols}
          rows={count.lines.slice().sort((a, b) => {
            const skuCmp = a.product.sku.localeCompare(b.product.sku);
            if (skuCmp !== 0) return skuCmp;
            const lotCmp = (a.lot?.lotNumber ?? '').localeCompare(b.lot?.lotNumber ?? '');
            if (lotCmp !== 0) return lotCmp;
            return a.location.fullPath.localeCompare(b.location.fullPath);
          })}
          rowKey={(l) => l.id}
        />
      </section>

      <ConfirmModal
        open={!!countLineTarget}
        title={t('Enter counted quantity', 'إدخال الكمية المعدودة')}
        confirmLabel={t('Save count', 'حفظ العد')}
        loading={countLineMut.isPending}
        onConfirm={submitAdminCount}
        onClose={() => setCountLineTarget(null)}
      >
        {countLineTarget ? (
          <div className="space-y-3">
            <p className="text-xs text-text-muted">
              <span className="font-mono font-semibold text-text-strong">{countLineTarget.product.sku}</span>{' '}
              — {countLineTarget.product.name}
              {countLineTarget.lot ? ` · ${t('Lot', 'الدفعة')}: ${countLineTarget.lot.lotNumber}` : ''}
              {' · '}
              {countLineTarget.location.fullPath}
              {' · '}
              {t('Expected', 'المتوقع')}:{' '}
              <span className="font-mono font-semibold">
                {Number(countLineTarget.expectedQuantity).toLocaleString()}
              </span>
            </p>
            <TextField
              label={t('Actual physical quantity', 'الكمية الفعلية')}
              type="number"
              min={0}
              step="any"
              value={countQty}
              onChange={(e) => setCountQty(e.target.value)}
              autoFocus
            />
            <TextField
              label={t('Notes (optional)', 'ملاحظات (اختياري)')}
              value={countNotes}
              onChange={(e) => setCountNotes(e.target.value)}
            />
          </div>
        ) : null}
      </ConfirmModal>

      <ConfirmModal
        open={assignOpen}
        title={t('Assign employee', 'تعيين موظف')}
        confirmLabel={t('Assign & notify', 'تعيين وإشعار')}
        loading={assignMut.isPending}
        onConfirm={() => assignMut.mutate()}
        onClose={() => setAssignOpen(false)}
      >
        <SelectField
          label={t('Employee', 'الموظف')}
          name="assignWorker"
          value={selectedWorkerId}
          onChange={(e) => setSelectedWorkerId(e.target.value)}
          options={[
            { value: '', label: t('Unassigned (pool)', 'غير مكلف (متاح للجميع)') },
            ...(workersQuery.data ?? []).map((w) => ({ value: w.id, label: w.displayName })),
          ]}
        />
      </ConfirmModal>

      <ConfirmModal
        open={confirmOpen}
        title={t('Confirm cycle count & update stock?', 'تأكيد الجرد وتحديث المخزون؟')}
        confirmLabel={t('Confirm & complete', 'تأكيد وإكمال')}
        loading={confirmMut.isPending}
        onConfirm={() => confirmMut.mutate()}
        onClose={() => setConfirmOpen(false)}
      >
        {t(
          'Confirming will immediately update stock quantities for every changed lot and location, record an Adjustment in Stock Movement, and lock this cycle count.',
          'التأكيد سيقوم فوراً بتحديث كميات المخزون لكل دفعة وموقع متغير، وتسجيل حركة تعديل في حركة المخزون، وإغلاق جلسة الجرد.',
        )}
      </ConfirmModal>

      <ConfirmModal
        open={cancelOpen}
        title={t('Cancel cycle count?', 'إلغاء جلسة الجرد؟')}
        confirmLabel={t('Cancel count', 'إلغاء الجرد')}
        danger
        loading={cancelMut.isPending}
        onConfirm={() => cancelMut.mutate()}
        onClose={() => setCancelOpen(false)}
      >
        {t(
          'This cycle count session will be cancelled and no stock adjustments will be posted.',
          'سيتم إلغاء جلسة الجرد ولن يتم ترحيل أي تعديلات على المخزون.',
        )}
      </ConfirmModal>

      <ConfirmModal
        open={!!reviewTarget}
        title={
          reviewAction === 'approve'
            ? t('Approve variance', 'الموافقة على الفرق')
            : t('Reject variance', 'رفض الفرق')
        }
        confirmLabel={t('Confirm', 'تأكيد')}
        loading={reviewMut.isPending}
        onConfirm={() => reviewMut.mutate()}
        onClose={() => setReviewTarget(null)}
      >
        <div className="space-y-3">
          <p>{t('Set reason code and optional notes.', 'حدد سبب الفرق وملاحظات اختيارية.')}</p>
          {reviewAction === 'approve' ? (
            <SelectField
              label={t('Reason code', 'رمز السبب')}
              name="reason"
              value={reviewReason}
              onChange={(e) => setReviewReason(e.target.value as VarianceReasonCode)}
              options={(reasonCodes.data?.codes ?? []).map((c) => ({
                value: c,
                label: REASON_LABELS[c] ? (isArabic ? REASON_LABELS[c].ar : REASON_LABELS[c].en) : c,
              }))}
            />
          ) : null}
          <TextField
            label={t('Notes', 'ملاحظات')}
            value={reviewNotes}
            onChange={(e) => setReviewNotes(e.target.value)}
          />
        </div>
      </ConfirmModal>
    </div>
  );
}
