import { useCallback, useEffect, useRef, useState } from 'react';

import { addToReview, type ApplyOutcome, type LookupOutcome, type ReviewEntry } from '../../lib/scanner/scan-review';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { OmsOrderScanSearchModal, type OmsScanResult } from '../oms/OmsOrderScanSearchModal';
import { isArabicUi } from '../../lib/ui-text';

type Phase = 'scan' | 'review' | 'applying' | 'done';

interface ScanThenReviewProps<P> {
  open: boolean;
  /** Called once the whole session is over (cancelled, or applied and closed). */
  onClose: () => void;
  isArabic?: boolean;
  /** Scan window texts (unchanged window). */
  title: string;
  hint?: string;
  submitLabel?: string;
  /** The status the orders will get, as the employee reads it ("Returned"). */
  targetLabel: string;
  /** Read-only lookup of one scanned code. */
  lookup: (code: string) => Promise<LookupOutcome<P>>;
  /** Changes one order; called one after another on Apply. */
  apply: (entry: ReviewEntry<P>) => Promise<ApplyOutcome>;
  /** After Apply has gone through the list (refresh the page's data). */
  onApplied?: () => void;
}

/**
 * M2-09 "scan first, confirm once". The scan window only looks the orders up and lists them. Done
 * opens the list for a last check: wrong orders can be removed, Cancel changes nothing, and Apply
 * changes each order through the page's normal per-order action, with the result on each row.
 */
export function ScanThenReview<P>({
  open,
  onClose,
  isArabic = isArabicUi(),
  title,
  hint,
  submitLabel,
  targetLabel,
  lookup,
  apply,
  onApplied,
}: ScanThenReviewProps<P>) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [phase, setPhase] = useState<Phase>('scan');
  const [entries, setEntries] = useState<ReviewEntry<P>[]>([]);
  const entriesRef = useRef<ReviewEntry<P>[]>([]);
  const [lookingUp, setLookingUp] = useState(0);
  const [results, setResults] = useState<Record<string, ApplyOutcome>>({});
  const [applyingId, setApplyingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPhase('scan');
    setEntries([]);
    entriesRef.current = [];
    setLookingUp(0);
    setResults({});
    setApplyingId(null);
  }, [open]);

  const setList = (next: ReviewEntry<P>[]) => {
    entriesRef.current = next;
    setEntries(next);
  };

  const handleScan = useCallback(
    async (code: string): Promise<OmsScanResult> => {
      setLookingUp((n) => n + 1);
      try {
        const found = await lookup(code);
        if (!found.ok) {
          return { ok: false, message: found.message, headline: t('Not added', 'لم تتم الإضافة'), code, detail: found.detail ?? found.message };
        }
        const { entry } = found;
        const { list, added } = addToReview(entriesRef.current, entry);
        if (!added) {
          return {
            ok: true,
            tone: 'warning',
            message: `${entry.title} — ${t('already in the list', 'موجود في القائمة مسبقاً')}`,
            headline: t('Already scanned', 'تم مسحها مسبقاً'),
            code: entry.title,
            detail: t('This order is already in the list.', 'هذا الطلب موجود في القائمة.'),
          };
        }
        setList(list);
        return {
          ok: true,
          tone: entry.noChange ? 'warning' : 'ok',
          // Client 2026-12-16: "will be set to …" (سيتم التحويل إلى تم التسليم) read as if it had already
          // happened, and a status name like «تم التسليم» read oddly after «إلى». Nothing changes until
          // Apply, so every line says when it happens, with the status name quoted.
          message: entry.noChange
            ? `${entry.title} — ${t(`already "${targetLabel}", no change`, `حالته «${targetLabel}» مسبقاً، بدون تغيير`)}`
            : `${entry.title} — ${t(`becomes "${targetLabel}" on Apply`, `ستتغيّر إلى «${targetLabel}» عند التطبيق`)}`,
          headline: entry.noChange ? t('No change needed', 'لا يلزم تغيير') : t('Added to the list', 'أُضيف إلى القائمة'),
          code: entry.title,
          detail: entry.noChange
            ? t(`Already "${targetLabel}". Nothing will change.`, `حالته «${targetLabel}» مسبقاً. لن يتغيّر شيء.`)
            : t(`Becomes "${targetLabel}" when you press Apply.`, `ستتغيّر حالته إلى «${targetLabel}» عند الضغط على «تطبيق».`),
        };
      } finally {
        setLookingUp((n) => n - 1);
      }
    },
    [lookup, targetLabel, isArabic],
  );

  const finishScanning = () => {
    if (entriesRef.current.length > 0 || lookingUp > 0) setPhase('review');
    else onClose();
  };

  const remove = (id: string) => setList(entriesRef.current.filter((e) => e.id !== id));

  const applyAll = async () => {
    const list = entriesRef.current;
    if (list.length === 0) return;
    setPhase('applying');
    for (const entry of list) {
      setApplyingId(entry.id);
      let outcome: ApplyOutcome;
      try {
        outcome = await apply(entry);
      } catch (error) {
        outcome = { state: 'error', message: error instanceof Error ? error.message : t('Failed', 'فشل') };
      }
      setResults((prev) => ({ ...prev, [entry.id]: outcome }));
    }
    setApplyingId(null);
    setPhase('done');
    onApplied?.();
  };

  const closeReview = () => {
    if (phase === 'applying') return;
    onClose();
  };

  const counts = Object.values(results).reduce(
    (acc, r) => ({ ...acc, [r.state]: acc[r.state] + 1 }),
    { ok: 0, unchanged: 0, error: 0 } as Record<ApplyOutcome['state'], number>,
  );
  const summary =
    phase === 'done'
      ? [
          counts.ok ? t(`${counts.ok} updated`, `تم تحديث ${counts.ok}`) : null,
          counts.unchanged ? t(`${counts.unchanged} no change`, `بدون تغيير ${counts.unchanged}`) : null,
          counts.error ? t(`${counts.error} failed`, `فشل ${counts.error}`) : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : lookingUp > 0
        ? t('Looking up the last scan…', 'جاري البحث عن آخر مسح…')
        : t(`${entries.length} in the list`, `${entries.length} في القائمة`);

  const n = entries.length;
  const applyText =
    n === 0
      ? t('Nothing to apply', 'لا شيء للتطبيق')
      : n === 1
        ? t('Apply to 1 order', 'تطبيق على طلب واحد')
        : t(`Apply to ${n} orders`, `تطبيق على ${n} طلبات`);
  const reviewing = phase === 'review';

  return (
    <>
      <OmsOrderScanSearchModal
        open={open && phase === 'scan'}
        keepOpen
        isArabic={isArabic}
        title={title}
        hint={hint}
        submitLabel={submitLabel}
        onClose={finishScanning}
        onScan={handleScan}
      />
      <Modal
        open={open && phase !== 'scan'}
        onClose={closeReview}
        title={t(`Check before setting to "${targetLabel}"`, `راجع قبل تغيير الحالة إلى «${targetLabel}»`)}
        widthClass="max-w-lg"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <span className="text-xs tabular-nums text-text-muted" aria-live="polite">
              {summary}
            </span>
            <div className="flex flex-wrap gap-2">
              {phase === 'done' ? (
                <Button onClick={onClose}>{t('Close', 'إغلاق')}</Button>
              ) : (
                <>
                  <Button variant="secondary" onClick={onClose} disabled={!reviewing}>
                    {t('Cancel', 'إلغاء')}
                  </Button>
                  <Button variant="secondary" onClick={() => setPhase('scan')} disabled={!reviewing}>
                    {t('Scan more', 'مسح المزيد')}
                  </Button>
                  <Button onClick={() => void applyAll()} disabled={!reviewing || n === 0 || lookingUp > 0} loading={phase === 'applying'}>
                    {applyText}
                  </Button>
                </>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-text-muted">
            {phase === 'done'
              ? t('Done. Each order shows what happened.', 'تم. يظهر بجانب كل طلب ما حدث.')
              : t(
                  `Nothing has changed yet. Remove any order that should not become "${targetLabel}", then apply.`,
                  `لم يتغير شيء بعد. أزل أي طلب لا يجب أن تصبح حالته «${targetLabel}»، ثم طبّق.`,
                )}
          </p>
          <ol
            aria-label={t('Orders to change', 'الطلبات المراد تغييرها')}
            className="max-h-80 space-y-1 overflow-y-auto pe-1"
          >
            {entries.map((entry) => {
              const result = results[entry.id];
              return (
                <li
                  key={entry.id}
                  data-result={result?.state ?? (applyingId === entry.id ? 'applying' : 'waiting')}
                  className="flex items-start gap-3 rounded-lg border border-border-subtle bg-surface-card px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div dir="auto" className="break-words font-mono text-sm font-semibold text-text-body">
                      {entry.title}
                    </div>
                    <div dir="auto" className="mt-0.5 text-xs text-text-muted">
                      {entry.noChange
                        ? t(`Already "${targetLabel}"`, `حالته «${targetLabel}» مسبقاً`)
                        : `${entry.from ?? '—'} ${isArabic ? '←' : '→'} ${targetLabel}`}
                    </div>
                    {result?.state === 'error' ? (
                      <div dir="auto" className="mt-1 break-words text-xs text-rose-700 dark:text-rose-300">
                        {result.message}
                      </div>
                    ) : null}
                  </div>
                  <RowState
                    isArabic={isArabic}
                    result={result}
                    applying={applyingId === entry.id}
                    noChange={!!entry.noChange}
                  />
                  {reviewing ? (
                    <button
                      type="button"
                      onClick={() => remove(entry.id)}
                      aria-label={t(`Remove ${entry.title}`, `إزالة ${entry.title}`)}
                      title={t('Remove from the list', 'إزالة من القائمة')}
                      className="-me-1 shrink-0 rounded-md p-1.5 text-text-faint transition-colors duration-150 hover:bg-surface-hover hover:text-text-body"
                    >
                      <i className="fa-solid fa-xmark text-sm" aria-hidden />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ol>
          {n === 0 && lookingUp === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-3 py-2 text-center text-xs text-text-faint">
              {t('The list is empty. Scan more or cancel.', 'القائمة فارغة. امسح المزيد أو ألغِ.')}
            </p>
          ) : null}
        </div>
      </Modal>
    </>
  );
}

function RowState({
  isArabic = isArabicUi(),
  result,
  applying,
  noChange,
}: {
  isArabic: boolean;
  result?: ApplyOutcome;
  applying: boolean;
  noChange: boolean;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const chip = 'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold';
  if (applying) {
    return (
      <span className={`${chip} text-text-muted`}>
        <i className="fa-solid fa-spinner fa-spin" aria-hidden /> {t('Applying', 'جاري التطبيق')}
      </span>
    );
  }
  if (result?.state === 'ok') {
    return (
      <span className={`${chip} bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200`}>
        {t('Updated', 'تم التحديث')}
      </span>
    );
  }
  if (result?.state === 'unchanged' || (!result && noChange)) {
    return (
      <span className={`${chip} bg-surface-sunken text-text-muted`}>{t('No change', 'بدون تغيير')}</span>
    );
  }
  if (result?.state === 'error') {
    return (
      <span className={`${chip} bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200`}>
        {t('Failed', 'فشل')}
      </span>
    );
  }
  return null;
}
