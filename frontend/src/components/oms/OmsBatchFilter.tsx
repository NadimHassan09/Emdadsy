import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { Button, Icon, Input } from '@ds5';
import { OmsApi } from '../../api/oms';
import { QK } from '../../constants/query-keys';
import { omsBatchLabel } from '../../lib/oms-batch-groups';

/** Owner 2026-12-19: find a batch by its ID or its name and show only its orders. */
export function OmsBatchFilter({
  label,
  isArabic,
  onPick,
}: {
  /** Label of the batch being shown, or null when the filter is off. */
  label: string | null;
  isArabic: boolean;
  onPick: (batchId: string) => void;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = window.setTimeout(() => setSearch(text.trim()), 250);
    return () => window.clearTimeout(id);
  }, [text]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const batches = useQuery({
    queryKey: [...QK.omsBatches, 'filter', search],
    queryFn: () => OmsApi.listBatches(search || undefined),
    enabled: open,
  });

  const pick = (id: string) => {
    onPick(id);
    setOpen(false);
    setText('');
  };

  return (
    <div
      ref={box}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false);
      }}
    >
      <Button icon="layers" iconRight="chevron-down" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
        <span className="ed-truncate" dir={label ? 'auto' : undefined} style={{ maxWidth: 220 }}>
          {label ?? t('Batch: all', 'المجموعة: الكل')}
        </span>
      </Button>
      {open ? (
        <div
          role="dialog"
          aria-label={t('Filter by batch', 'تصفية حسب المجموعة')}
          className="ed-menu"
          style={{ insetInlineStart: 0, top: 'calc(100% + 4px)', width: 320, zIndex: 30 }}
        >
          <Input
            autoFocus
            icon="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('Batch ID or name', 'رقم المجموعة أو اسمها')}
            aria-label={t('Batch ID or name', 'رقم المجموعة أو اسمها')}
          />
          <div className="mt-2 max-h-72 overflow-y-auto">
            {label ? (
              <button type="button" className="ed-menu-item" onClick={() => pick('')}>
                {t('All batches', 'كل المجموعات')}
              </button>
            ) : null}
            {batches.isLoading ? (
              <p className="px-3 py-2 text-sm ed-muted">{t('Loading…', 'جارٍ التحميل…')}</p>
            ) : batches.isError ? (
              <p className="px-3 py-2 text-sm ed-error">{t('Could not load batches.', 'تعذر تحميل المجموعات.')}</p>
            ) : (batches.data ?? []).length === 0 ? (
              <p className="px-3 py-2 text-sm ed-muted">{t('No batches found.', 'لا توجد مجموعات.')}</p>
            ) : (
              (batches.data ?? []).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className="ed-menu-item"
                  onClick={() => pick(b.id)}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <Icon name="layers" />
                    <bdi className="truncate">{omsBatchLabel(b)}</bdi>
                  </span>
                  <span className="shrink-0 text-xs ed-muted">
                    {t(`${b.orderCount} orders`, `${b.orderCount} طلب`)}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
