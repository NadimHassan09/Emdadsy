import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { Alert, Badge } from '@ds';
import { CycleCountApi } from '../../api/cycle-count';
import { BarcodeScanModal } from '../../components/BarcodeScanModal';
import { Button } from '../../components/Button';
import { ConfirmModal } from '../../components/ConfirmModal';
import { PageHeader } from '../../components/PageHeader';
import { StatusBadge } from '../../components/StatusBadge';
import { TextField } from '../../components/TextField';
import { useToast } from '../../components/ToastProvider';
import { useAuth } from '../../auth/AuthContext';
import { QK } from '../../constants/query-keys';
import { WorkerProfileOnboardingBanner } from '../../components/users/WorkerProfileOnboardingBanner';
import { canExecuteCycleCount } from '../../lib/rbac';

type LineDraft = { qty: string; notes: string };

export function CycleCountExecutePage() {
  const { id = '' } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const canExecute = canExecuteCycleCount(user);
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);

  const [drafts, setDrafts] = useState<Record<string, LineDraft>>({});
  const [savingLineId, setSavingLineId] = useState<string | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [highlightedLineId, setHighlightedLineId] = useState<string | null>(null);

  const taskQuery = useQuery({
    queryKey: QK.cycleCount.execution(id),
    queryFn: () => CycleCountApi.getExecutionTask(id),
    enabled: !!id && canExecute,
  });

  const claimMut = useMutation({
    mutationFn: () => CycleCountApi.claimExecutionTask(id),
    onSuccess: (data) => {
      qc.setQueryData(QK.cycleCount.execution(id), data);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  useEffect(() => {
    if (!taskQuery.data || claimMut.isPending || claimMut.isSuccess) return;
    if (taskQuery.data.status === 'scheduled') {
      claimMut.mutate();
    }
  }, [taskQuery.data?.status]);

  // Seed input drafts from server values without overwriting active unsaved user edits.
  useEffect(() => {
    if (!taskQuery.data) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const product of taskQuery.data.products) {
        for (const loc of product.locations) {
          if (!next[loc.lineId]) {
            next[loc.lineId] = {
              qty: loc.actualQuantity != null ? String(Number(loc.actualQuantity)) : '',
              notes: loc.countNotes ?? '',
            };
          }
        }
      }
      return next;
    });
  }, [taskQuery.data]);

  const invalidate = useCallback(() => {
    qc.invalidateQueries({ queryKey: QK.cycleCount.execution(id) });
    qc.invalidateQueries({ queryKey: QK.cycleCount.myTasks('') });
    qc.invalidateQueries({ queryKey: QK.cycleCount.all });
    qc.invalidateQueries({ queryKey: QK.inventoryStock });
    qc.invalidateQueries({ queryKey: QK.ledger });
  }, [qc, id]);

  const countLineMut = useMutation({
    mutationFn: ({
      lineId,
      actualQuantity,
      countNotes,
    }: {
      lineId: string;
      actualQuantity: string;
      countNotes?: string;
    }) => {
      setSavingLineId(lineId);
      return CycleCountApi.submitLineCount(id, lineId, actualQuantity, countNotes);
    },
    onSuccess: (updatedTask, vars) => {
      setSavingLineId(null);
      qc.setQueryData(QK.cycleCount.execution(id), updatedTask);
      setDrafts((prev) => ({
        ...prev,
        [vars.lineId]: {
          qty: vars.actualQuantity,
          notes: vars.countNotes ?? '',
        },
      }));
      invalidate();
      toast.success(
        t('Quantity saved. You can still edit it until you confirm.', 'تم حفظ الكمية. يمكنك تعديلها حتى التأكيد النهائي.'),
      );
    },
    onError: (e: Error) => {
      setSavingLineId(null);
      toast.error(e.message);
    },
  });

  const confirmMut = useMutation({
    mutationFn: () => CycleCountApi.confirmExecutionTask(id),
    onSuccess: (res) => {
      setConfirmOpen(false);
      toast.success(
        res.variancesPosted && res.variancesPosted > 0
          ? t(
              `Cycle count confirmed — ${res.variancesPosted} location(s) updated in stock.`,
              `تم تأكيد الجرد وتحديث المخزون في ${res.variancesPosted} موقع.`,
            )
          : t('Cycle count confirmed and completed.', 'تم تأكيد وإكمال الجرد بنجاح.'),
      );
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const task = taskQuery.data;
  const products = task?.products ?? [];
  const isCompleted = task?.status === 'completed' || task?.status === 'cancelled';

  const progressPct = task
    ? Math.round(
        ((task.progress.counted + task.progress.skipped) / Math.max(task.progress.totalLines, 1)) * 100,
      )
    : 0;

  const allLinesFlat = useMemo(
    () =>
      products.flatMap((p) =>
        p.locations.map((loc) => ({
          productName: p.name,
          sku: p.sku,
          uom: p.uom,
          ...loc,
        })),
      ),
    [products],
  );

  const handleScan = (code: string) => {
    const c = code.trim().toLowerCase();
    if (!c) return;
    for (const p of products) {
      const locMatch = p.locations.find((l) => l.location.barcode.toLowerCase() === c);
      if (locMatch) {
        setHighlightedLineId(locMatch.lineId);
        setScanOpen(false);
        toast.success(t(`Location ${locMatch.location.fullPath} highlighted.`, `تم تحديد الموقع ${locMatch.location.fullPath}.`));
        return;
      }
      if (p.sku.toLowerCase() === c || p.barcode?.toLowerCase() === c) {
        const firstLine = p.locations[0];
        if (firstLine) setHighlightedLineId(firstLine.lineId);
        setScanOpen(false);
        toast.success(t(`Product ${p.name} highlighted.`, `تم تحديد المنتج ${p.name}.`));
        return;
      }
    }
    toast.error(t('No matching product or location.', 'لا منتج أو موقع مطابق.'));
  };

  const saveLine = (lineId: string) => {
    const draft = drafts[lineId] ?? { qty: '', notes: '' };
    const trimmed = draft.qty.trim();
    if (trimmed === '' || Number(trimmed) < 0 || !Number.isFinite(Number(trimmed))) {
      toast.error(t('Enter a valid non-negative quantity.', 'أدخل كمية صحيحة غير سالبة.'));
      return;
    }
    countLineMut.mutate({
      lineId,
      actualQuantity: trimmed,
      countNotes: draft.notes.trim() || undefined,
    });
  };

  if (!canExecute) {
    return (
      <div>
        <PageHeader
          title={t('Cycle count task', 'مهمة الجرد الدوري')}
          description={t('Worker profile required', 'يتطلب ملف عامل')}
          actions={
            <Link to="/cycle-count">
              <Button variant="ghost">{t('Dashboard', 'لوحة الجرد')}</Button>
            </Link>
          }
        />
        <WorkerProfileOnboardingBanner t={t} operatorUserId={user?.id} />
      </div>
    );
  }

  if (taskQuery.isLoading) {
    return <p className="text-sm text-text-muted">{t('Loading…', 'جاري التحميل…')}</p>;
  }

  if (taskQuery.isError || !task) {
    return (
      <div className="space-y-3">
        <Alert
          variant="error"
          title={t('Could not load count task.', 'تعذر تحميل مهمة الجرد.')}
          description={
            taskQuery.isError
              ? (taskQuery.error as Error)?.message
              : t('Task not found.', 'المهمة غير موجودة.')
          }
        />
        <Link to="/cycle-count/my-tasks">
          <Button variant="ghost">{t('My cycle counts', 'مهام الجرد')}</Button>
        </Link>
      </div>
    );
  }

  const busy = countLineMut.isPending || confirmMut.isPending;

  return (
    <div className="pb-28 sm:pb-8">
      <PageHeader
        title={t('Cycle count task', 'مهمة الجرد الدوري')}
        description={`${task.warehouse.code} · ${task.progress.totalLines - task.progress.pending}/${task.progress.totalLines} ${t('locations counted', 'موقع تم عدّه')}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/cycle-count/my-tasks">
              <Button variant="ghost">{t('My tasks', 'مهامي')}</Button>
            </Link>
            {!isCompleted ? (
              <Button variant="secondary" onClick={() => setScanOpen(true)}>
                {t('Scan barcode', 'مسح باركود')}
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="sticky top-0 z-sticky mb-4 rounded-lg border border-border bg-surface-card/95 p-3 backdrop-blur-sm">
        <div className="mb-2 flex items-center justify-between text-sm">
          <StatusBadge status={task.status} />
          <span className="font-mono text-xs text-text-body">{progressPct}%</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-surface-card-muted">
          <div className="h-full bg-cta transition-all" style={{ width: `${progressPct}%` }} />
        </div>
        <p className="mt-2 text-xs text-text-muted">
          {isCompleted
            ? t(
                'Cycle count confirmed and locked. Inventory quantities have been updated per lot and location.',
                'تم تأكيد الجرد وإغلاقه. تم تحديث كميات المخزون حسب كل دفعة وموقع.',
              )
            : t(
                'Enter the actual quantity for each lot & shelf below. You can freely edit any entered quantity until you click "Confirm & update stock".',
                'أدخل الكمية الفعلية لكل دفعة ورف أدناه. يمكنك تعديل أي كمية بحرية حتى تضغط "تأكيد وتحديث المخزون".',
              )}
        </p>
      </div>

      {claimMut.isError ? (
        <Alert
          variant="error"
          title={t('Could not claim count session', 'تعذر استلام الجلسة')}
          description={(claimMut.error as Error)?.message}
          className="mb-4"
        />
      ) : null}

      <div className="space-y-4">
        {products.map((product) => (
          <section
            key={product.productId}
            className="rounded-lg border border-border bg-surface-card p-4 shadow-sm"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2">
              <div>
                <h2 className="text-base font-semibold text-text-strong">{product.name}</h2>
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-text-muted">
                  <span>{product.sku}</span>
                  {product.barcode ? <span>· {product.barcode}</span> : null}
                  <span>· {product.uom}</span>
                </div>
              </div>
              <Badge tone={product.pendingCount === 0 ? 'success' : 'warning'} size="xs">
                {product.completedCount}/{product.locations.length} {t('counted', 'تم عدّه')}
              </Badge>
            </div>

            <div className="space-y-3">
              {product.locations.map((loc) => {
                const draft = drafts[loc.lineId] ?? {
                  qty: loc.actualQuantity != null ? String(Number(loc.actualQuantity)) : '',
                  notes: loc.countNotes ?? '',
                };
                const isSaved = loc.status === 'counted';
                const isModified =
                  isSaved &&
                  loc.actualQuantity != null &&
                  draft.qty.trim() !== String(Number(loc.actualQuantity));
                const isHighlighted = highlightedLineId === loc.lineId;

                return (
                  <div
                    key={loc.lineId}
                    data-testid={`cc-exec-line-${loc.lineId}`}
                    className={`rounded-lg border p-3 transition ${
                      isHighlighted
                        ? 'border-brand-500 bg-brand-50/40 dark:bg-brand-950/30'
                        : isSaved
                          ? 'border-emerald-200 bg-emerald-50/30 dark:border-emerald-900/60 dark:bg-emerald-950/20'
                          : 'border-border-subtle bg-surface-panel'
                    }`}
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-semibold text-text-strong">
                            {loc.location.fullPath}
                          </span>
                          <Badge tone="info" size="xs">
                            {loc.lot
                              ? `${t('Lot', 'الدفعة')}: ${loc.lot.lotNumber}`
                              : t('No lot', 'بدون دفعة')}
                          </Badge>
                        </div>
                        <div className="font-mono text-[11px] text-text-muted">
                          {t('Shelf barcode', 'باركود الرف')}: {loc.location.barcode}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {isSaved && loc.actualQuantity != null ? (
                          <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                            {t('Saved:', 'المحفوظ:')} {Number(loc.actualQuantity).toLocaleString()}
                          </span>
                        ) : null}
                        <StatusBadge status={loc.status} />
                      </div>
                    </div>

                    {!isCompleted ? (
                      <div className="mt-2 grid gap-2 sm:grid-cols-[150px_1fr_auto] sm:items-end">
                        <TextField
                          label={t('Actual quantity', 'الكمية الفعلية')}
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          value={draft.qty}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [loc.lineId]: { ...draft, qty: e.target.value },
                            }))
                          }
                          disabled={busy}
                        />
                        <TextField
                          label={t('Notes (optional)', 'ملاحظات (اختياري)')}
                          value={draft.notes}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [loc.lineId]: { ...draft, notes: e.target.value },
                            }))
                          }
                          disabled={busy}
                        />
                        <Button
                          variant={isSaved && !isModified ? 'secondary' : 'primary'}
                          className="min-h-[40px]"
                          disabled={busy}
                          loading={savingLineId === loc.lineId}
                          onClick={() => saveLine(loc.lineId)}
                        >
                          {isSaved
                            ? t('Update qty', 'تعديل الكمية')
                            : t('Save qty', 'حفظ الكمية')}
                        </Button>
                      </div>
                    ) : (
                      <div className="mt-2 text-xs text-text-body">
                        {t('Final confirmed quantity:', 'الكمية النهائية المؤكدة:')}{' '}
                        <span className="font-mono font-semibold">
                          {loc.actualQuantity != null ? Number(loc.actualQuantity).toLocaleString() : '—'}
                        </span>
                        {loc.countNotes ? <span className="text-text-muted"> · {loc.countNotes}</span> : null}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {!isCompleted ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg sm:static sm:mt-6 sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none">
          <div className="mx-auto flex max-w-3xl items-center justify-end gap-3">
            {task.progress.pending > 0 ? (
              <span className="text-xs text-text-muted">
                {t(
                  `Save actual quantities for ${task.progress.pending} remaining location(s) to confirm.`,
                  `احفظ الكمية الفعلية لـ ${task.progress.pending} موقع متبقي للتأكيد.`,
                )}
              </span>
            ) : null}
            <Button
              variant="primary"
              className="min-h-[48px] px-6"
              disabled={busy || task.progress.pending > 0}
              loading={confirmMut.isPending}
              onClick={() => setConfirmOpen(true)}
            >
              {t('Confirm & update stock', 'تأكيد وتحديث المخزون')}
            </Button>
          </div>
        </div>
      ) : null}

      <BarcodeScanModal open={scanOpen} onClose={() => setScanOpen(false)} onScan={handleScan} />

      <ConfirmModal
        open={confirmOpen}
        title={t('Confirm cycle count & update stock?', 'تأكيد الجرد وتحديث المخزون؟')}
        confirmLabel={t('Confirm & complete', 'تأكيد وإكمال')}
        loading={confirmMut.isPending}
        onConfirm={() => confirmMut.mutate()}
        onClose={() => setConfirmOpen(false)}
      >
        <div className="space-y-3 text-sm">
          <p>
            {t(
              'Once confirmed, the entered quantities will immediately become the actual stock quantities in each lot and location, and this cycle count will be locked.',
              'بمجرد التأكيد، ستصبح الكميات المدخلة هي الكميات الفعلية المتاحة في كل دفعة وموقع، وسيتم إغلاق الجرد.',
            )}
          </p>
          <div className="max-h-48 divide-y divide-border-subtle overflow-y-auto rounded border border-border-subtle text-xs">
            {allLinesFlat.map((l) => (
              <div key={l.lineId} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                <div>
                  <span className="font-medium">{l.productName}</span>
                  <span className="text-text-muted">
                    {' '}
                    · {l.location.fullPath}
                    {l.lot ? ` · ${l.lot.lotNumber}` : ''}
                  </span>
                </div>
                <span className="font-mono font-semibold">
                  {l.actualQuantity != null ? Number(l.actualQuantity).toLocaleString() : '—'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </ConfirmModal>
    </div>
  );
}
