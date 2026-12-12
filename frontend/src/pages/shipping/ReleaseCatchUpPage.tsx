import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { Card, ListPageHeader } from '@ds';

import {
  ReleaseCatchUpApi,
  type CatchUpApplyResult,
  type CatchUpBlockReason,
  type CatchUpRow,
} from '../../api/shipping';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../../components/Button';
import { ConfirmModal } from '../../components/ConfirmModal';
import { Column, DataTable } from '../../components/DataTable';
import { OmsStatusBadge } from '../../components/oms/OmsStatusBadge';
import { TextField } from '../../components/TextField';
import { useToast } from '../../components/ToastProvider';
import { toLocalInputValue } from '../../lib/release-catch-up';
import { useWmsTranslation } from '../../lib/ui-i18n';

const BLOCK_TEXT: Record<CatchUpBlockReason, [string, string]> = {
  not_left_warehouse: [
    'Not left the warehouse yet. A webhook would only record this; check it by hand.',
    'لم يخرج الطلب من المستودع بعد. الويب هوك كان سيسجّل الحدث فقط؛ راجعه يدويًا.',
  ],
  order_returned: [
    'The carrier says delivered, but the order is returned or waiting for its return. Decide by hand.',
    'شركة الشحن تقول تم التسليم، لكن الطلب مرتجع أو بانتظار الإرجاع. قرّر يدويًا.',
  ],
  order_cancelled: ['The order is cancelled. Nothing is applied to a cancelled order.', 'الطلب ملغى. لا يُطبَّق شيء على طلب ملغى.'],
  order_delivered: [
    'The order is delivered and the carrier now reports a return. Decide by hand.',
    'الطلب مُسلَّم وشركة الشحن تبلّغ الآن عن إرجاع. قرّر يدويًا.',
  ],
  updates_stopped: ['Carrier updates are stopped for this order.', 'تحديثات شركة الشحن موقوفة لهذا الطلب.'],
  carrier_switch_off: ['Webhook updates are switched off for this carrier.', 'تحديثات الويب هوك متوقفة لشركة الشحن هذه.'],
  cod_paid_out: [
    'The COD is already paid out or settled. Nothing is applied; handle it by hand.',
    'مبلغ التحصيل مدفوع أو مُسوّى. لا يُطبَّق شيء؛ عالجه يدويًا.',
  ],
  in_progress: ['Being applied right now.', 'يُطبَّق الآن.'],
};

const OUTCOME_TEXT: Record<CatchUpApplyResult['outcome'], [string, string]> = {
  applied: ['Applied', 'طُبِّق'],
  already_applied: ['Already had this status', 'كان بهذه الحالة'],
  refused: ['Not applied', 'لم يُطبَّق'],
  recorded_only: ['Recorded, order unchanged', 'سُجِّل، ولم يتغير الطلب'],
  nothing_to_apply: ['Nothing to apply', 'لا شيء للتطبيق'],
};

type ApiError = { response?: { data?: { error?: { message?: string }; message?: string | string[] } } };
function apiMessage(err: unknown): string | undefined {
  const data = (err as ApiError).response?.data;
  const msg = data?.error?.message ?? data?.message;
  return Array.isArray(msg) ? msg.join(' ') : msg;
}

/**
 * Post-release carrier catch-up (2026-12-12). While production is closed for a release, carrier
 * webhooks get 503 and may never be sent again; the poll still records what the carrier says. After
 * `open`, staff enter when the window started and see every in-flight order whose carrier status is
 * ahead of the order. A super admin applies it the way the webhook would have.
 */
export function ReleaseCatchUpPage() {
  const { t, isArabic, locale } = useWmsTranslation();
  const tr = (pair: [string, string]) => t(pair);
  const { user } = useAuth();
  const canApply = user?.role === 'super_admin';
  const toast = useToast();
  const qc = useQueryClient();

  const [input, setInput] = useState(() => toLocalInputValue(new Date(Date.now() - 2 * 3_600_000)));
  const [since, setSince] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirming, setConfirming] = useState<string[] | null>(null);
  const [results, setResults] = useState<CatchUpApplyResult[] | null>(null);

  const report = useQuery({
    queryKey: ['shipping', 'release-catch-up', since],
    queryFn: () => ReleaseCatchUpApi.report(since!),
    enabled: Boolean(since),
    retry: false,
  });
  const rows = useMemo(() => report.data?.rows ?? [], [report.data]);
  const applicable = rows.filter((r) => r.canApply);
  const blockedCount = rows.length - applicable.length;

  const apply = useMutation({
    mutationFn: (orderIds: string[]) => ReleaseCatchUpApi.apply({ since: since!, orderIds }),
    onSuccess: (res) => {
      setResults(res.results);
      setConfirming(null);
      setSelected(new Set());
      const applied = res.results.filter((r) => r.outcome === 'applied').length;
      const other = res.results.length - applied;
      if (other === 0) toast.success(t([`${applied} order(s) updated.`, `تم تحديث ${applied} طلب.`]));
      else
        toast.error(
          t([`${applied} updated, ${other} not changed. See the results below.`, `تم تحديث ${applied}، و${other} لم تتغير. راجع النتائج أدناه.`]),
        );
      void qc.invalidateQueries({ queryKey: ['shipping', 'release-catch-up'] });
    },
    onError: (err) => {
      setConfirming(null);
      toast.error(apiMessage(err) ?? t(['Could not apply.', 'تعذّر التطبيق.']));
    },
  });

  const onCheck = (e: FormEvent) => {
    e.preventDefault();
    const d = new Date(input);
    if (Number.isNaN(d.getTime())) {
      toast.error(t(['Enter when the release window started.', 'أدخل وقت بدء نافذة الإصدار.']));
      return;
    }
    setSelected(new Set());
    setResults(null);
    const iso = d.toISOString();
    if (iso === since) void report.refetch();
    else setSince(iso);
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allTicked = applicable.length > 0 && applicable.every((r) => selected.has(r.orderId));

  const columns: Column<CatchUpRow>[] = [
    ...(canApply
      ? [
          {
            header: (
              <input
                type="checkbox"
                aria-label={t(['Select all', 'تحديد الكل'])}
                checked={allTicked}
                disabled={applicable.length === 0}
                onChange={() => setSelected(allTicked ? new Set() : new Set(applicable.map((r) => r.orderId)))}
              />
            ),
            width: '2.5rem',
            accessor: (row: CatchUpRow) =>
              row.canApply ? (
                <input
                  type="checkbox"
                  aria-label={t(['Select', 'تحديد'])}
                  checked={selected.has(row.orderId)}
                  onChange={() => toggle(row.orderId)}
                />
              ) : null,
          } satisfies Column<CatchUpRow>,
        ]
      : []),
    {
      header: t(['Order', 'الطلب']),
      accessor: (row) => (
        <Link className="whitespace-nowrap font-medium text-brand-600 underline" to={`/oms/orders/${row.orderId}`}>
          {row.orderNumber}
        </Link>
      ),
    },
    {
      header: t(['Carrier', 'شركة الشحن']),
      accessor: (row) => (
        <div className="min-w-0">
          <div>{row.carrierName ?? row.carrierCode}</div>
          <div className="font-mono text-xs text-text-muted" dir="ltr">
            {row.awb ?? '—'}
          </div>
        </div>
      ),
    },
    { header: t(['Order status', 'حالة الطلب']), accessor: (row) => <OmsStatusBadge status={row.orderStatus} isArabic={isArabic} /> },
    {
      header: t(['Carrier says', 'حسب شركة الشحن']),
      accessor: (row) => (
        <div className="min-w-0 max-w-[18rem]">
          <div className="font-medium">{isArabic ? row.carrierLabelAr : row.carrierLabelEn}</div>
          {row.carrierText || row.carrierRawStatus ? (
            <div className="truncate text-xs text-text-muted" title={row.carrierText ?? row.carrierRawStatus ?? undefined}>
              {row.carrierText ?? row.carrierRawStatus}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      header: t(['Carrier time', 'وقت الحدث']),
      accessor: (row) => (
        <span className="whitespace-nowrap tabular-nums">{new Date(row.eventAt ?? row.polledAt).toLocaleString(locale)}</span>
      ),
    },
    {
      header: t(['Action', 'الإجراء']),
      accessor: (row) =>
        row.canApply ? (
          canApply ? (
            <Button type="button" variant="secondary" disabled={apply.isPending} onClick={() => setConfirming([row.orderId])}>
              {t(['Apply', 'تطبيق'])}
            </Button>
          ) : (
            <span className="text-text-muted">{t(['A super admin can apply it', 'يطبّقه مدير النظام'])}</span>
          )
        ) : (
          <span className="block max-w-[20rem] text-sm text-status-warning-fg">
            {row.blockedReason ? tr(BLOCK_TEXT[row.blockedReason]) : row.blockedMessage}
          </span>
        ),
    },
  ];

  const orderNumberOf = (id: string) => rows.find((r) => r.orderId === id)?.orderNumber ?? id.slice(0, 8);

  return (
    <div className="space-y-4">
      <ListPageHeader
        title={t(['Carrier catch-up', 'استدراك تحديثات الشحن'])}
        icon="fa-clock-rotate-left"
        subtitle={t([
          'After a release, carrier updates sent while the site was closed may be missing. Enter when the window started to see orders whose carrier is ahead of them.',
          'بعد الإصدار قد تكون تحديثات شركات الشحن المرسلة أثناء إغلاق الموقع ناقصة. أدخل وقت بدء النافذة لعرض الطلبات التي سبقتها شركة الشحن.',
        ])}
      />

      <Card>
        <form className="flex flex-wrap items-end gap-3 p-3" onSubmit={onCheck}>
          <div className="w-60">
            <TextField
              type="datetime-local"
              label={t(['Release window started at', 'بدأت نافذة الإصدار في'])}
              value={input}
              max={toLocalInputValue(new Date())}
              onChange={(e) => setInput(e.target.value)}
              required
            />
          </div>
          <Button type="submit" variant="brand" disabled={report.isFetching}>
            {t(['Check carriers', 'فحص شركات الشحن'])}
          </Button>
          {report.data ? (
            <p className="text-sm text-text-muted" aria-live="polite">
              {t([
                `${applicable.length} to apply, ${blockedCount} need a decision. Checked ${new Date(report.data.generatedAt).toLocaleTimeString(locale)}.`,
                `${applicable.length} للتطبيق، و${blockedCount} بحاجة لقرار. آخر فحص ${new Date(report.data.generatedAt).toLocaleTimeString(locale)}.`,
              ])}
            </p>
          ) : null}
        </form>
      </Card>

      {report.isError ? (
        <Card>
          <p className="p-3 text-sm text-status-danger-fg">
            {apiMessage(report.error) ?? t(['Could not load the report.', 'تعذّر تحميل التقرير.'])}
          </p>
        </Card>
      ) : null}

      {canApply && applicable.length > 0 ? (
        <Card>
          <div className="flex flex-wrap items-center gap-3 p-3">
            <span className="text-sm text-text-muted">{t([`${selected.size} selected`, `${selected.size} محدد`])}</span>
            <Button
              type="button"
              disabled={selected.size === 0 || apply.isPending}
              onClick={() => setConfirming([...selected])}
            >
              {t(['Apply selected', 'تطبيق المحدد'])}
            </Button>
          </div>
        </Card>
      ) : null}

      {results ? (
        <Card>
          <div className="space-y-2 p-3">
            <h2 className="text-sm font-semibold">{t(['Last apply', 'آخر تطبيق'])}</h2>
            <ul className="divide-y divide-border-subtle text-sm">
              {results.map((r) => (
                <li key={r.orderId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-1.5">
                  <Link className="font-medium text-brand-600 underline" to={`/oms/orders/${r.orderId}`}>
                    {r.orderNumber ?? r.orderId.slice(0, 8)}
                  </Link>
                  <span className={r.outcome === 'applied' ? 'text-status-success-fg' : 'text-status-warning-fg'}>
                    {tr(OUTCOME_TEXT[r.outcome])}
                  </span>
                  {r.outcome !== 'applied' ? (
                    <span className="text-text-muted">{r.reason ? tr(BLOCK_TEXT[r.reason]) : r.message}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </Card>
      ) : null}

      {since ? (
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(r) => r.orderId}
          loading={report.isLoading}
          empty={t([
            'Every in-flight order matches what its carrier reported since then.',
            'كل الطلبات قيد الشحن مطابقة لما أبلغت عنه شركات الشحن منذ ذلك الوقت.',
          ])}
        />
      ) : null}

      <ConfirmModal
        open={confirming !== null}
        title={t(['Apply the carrier status?', 'تطبيق حالة شركة الشحن؟'])}
        confirmLabel={t(['Apply', 'تطبيق'])}
        cancelLabel={t(['Cancel', 'إلغاء'])}
        loading={apply.isPending}
        onConfirm={() => confirming && apply.mutate(confirming)}
        onClose={() => (apply.isPending ? undefined : setConfirming(null))}
      >
        <div className="space-y-2 text-sm">
          <p>
            {confirming && confirming.length === 1
              ? t([`Order ${orderNumberOf(confirming[0])}`, `الطلب ${orderNumberOf(confirming[0])}`])
              : t([`${confirming?.length ?? 0} orders`, `${confirming?.length ?? 0} طلبات`])}
          </p>
          <p className="text-text-muted">
            {t([
              'Each order is checked again, then updated exactly as the carrier webhook would have done it: status, COD and returns follow. The order history shows it was applied after the release window, by you.',
              'يُفحص كل طلب من جديد ثم يُحدَّث تمامًا كما كان الويب هوك سيفعل: الحالة والتحصيل والإرجاع. يظهر في سجل الطلب أنه طُبِّق بعد نافذة الإصدار، باسمك.',
            ])}
          </p>
        </div>
      </ConfirmModal>
    </div>
  );
}
