import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { SettlementStatementView } from '../../components/finance/SettlementStatementView';
import { Link, useParams } from 'react-router-dom';

import { Card, ListPageHeader } from '@ds';

import { SettlementsApi, type SettlementDetail, type SettlementLine } from '../../api/settlements';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../../components/Button';
import { Column, DataTable } from '../../components/DataTable';
import { useToast } from '../../components/ToastProvider';
import {
  adminOwesText,
  reasonProblem,
  SETTLEMENT_EVENT_LABEL,
  SETTLEMENT_STATUS_LABEL,
  settlementActions,
  signedAmountProblem,
} from '../../lib/settlements';
import { apiErrorMessage } from './SettlementsPage';

const WRITERS = new Set(['super_admin', 'wh_manager', 'finance']);
const input = 'rounded-md border border-border-subtle bg-surface px-2 py-1';

/** Milestone 10 part A: one settlement, its lines, totals, actions and history. */
export function SettlementDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const toast = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const canWrite = !!user?.role && WRITERS.has(user.role);

  const q = useQuery({ queryKey: ['finance', 'settlements', id], queryFn: () => SettlementsApi.get(id), enabled: !!id });
  const s = q.data;

  const [reason, setReason] = useState('');
  const [desc, setDesc] = useState('');
  const [amount, setAmount] = useState('');
  const [lineReason, setLineReason] = useState('');
  const [reference, setReference] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [feeLine, setFeeLine] = useState<string | null>(null);
  const [fee, setFee] = useState('');

  const run = useMutation({
    mutationFn: (fn: () => Promise<SettlementDetail>) => fn(),
    onSuccess: (data) => {
      qc.setQueryData(['finance', 'settlements', id], data);
      void qc.invalidateQueries({ queryKey: ['finance', 'settlements'] });
      toast.success(t('Saved.', 'تم الحفظ.'));
    },
    onError: (err) => toast.error(apiErrorMessage(err, t('The change was refused.', 'تم رفض التغيير.'))),
  });

  if (q.isLoading) return <div className="p-4">{t('Loading…', 'جارٍ التحميل…')}</div>;
  if (!s) return <div className="p-4">{t('Settlement not found.', 'التسوية غير موجودة.')}</div>;

  const can = settlementActions(s.status);
  const write = canWrite && can.editLines;
  const active = s.lines.filter((l) => !l.removedAt);
  const removed = s.lines.filter((l) => l.removedAt);
  const customProblem = !desc.trim()
    ? t('Describe the line.', 'صف السطر.')
    : signedAmountProblem(amount, isArabic) ?? reasonProblem(reason, true, isArabic);
  const lineReasonProblem = reasonProblem(lineReason, can.reasonRequired, isArabic);

  const columns: Column<SettlementLine>[] = [
    {
      header: t('Line', 'السطر'),
      accessor: (l) => (
        <div>
          <div className="font-medium">{l.description}</div>
          {l.reason && <div className="text-xs text-text-muted">{t('Reason', 'السبب')}: {l.reason}</div>}
          {l.sourceChangedAt && (
            <div className="text-xs text-amber-700" data-testid="settlement-line-flag">
              {t('Source changed', 'تغير المصدر')}: {l.sourceChange}
            </div>
          )}
        </div>
      ),
    },
    { header: t('COD', 'التحصيل'), accessor: (l) => l.codAmount },
    { header: t('Fulfillment', 'التجهيز'), accessor: (l) => l.fulfillmentFee },
    {
      header: t('Shipping', 'الشحن'),
      accessor: (l) => (
        <span>
          {l.shippingFee}
          {l.shippingFeeEdited && <span className="ms-1 text-xs text-text-muted">({t('edited', 'معدّل')})</span>}
          {l.margin != null && <div className="text-xs text-text-muted">{t('Margin', 'الهامش')}: {l.margin}</div>}
        </span>
      ),
    },
    { header: t('COD fee', 'رسوم التحصيل'), accessor: (l) => l.codFee },
    { header: t('Subscription', 'الاشتراك'), accessor: (l) => l.subscriptionFee },
    { header: t('Adjustment', 'التعديل'), accessor: (l) => l.adjustment },
    { header: t('Net (client)', 'الصافي (للعميل)'), accessor: (l) => <span data-testid="settlement-line-net">{l.net}</span> },
    {
      header: '',
      accessor: (l) =>
        write ? (
          <div className="flex flex-wrap gap-1">
            <Button
              size="sm"
              variant="secondary"
              data-testid="settlement-line-remove"
              disabled={!!lineReasonProblem || run.isPending}
              title={lineReasonProblem ?? undefined}
              onClick={() => run.mutate(() => SettlementsApi.removeLine(s.id, l.id, lineReason.trim() || undefined))}
            >
              {t('Remove', 'إزالة')}
            </Button>
            {l.lineType === 'oms_order' && (
              <Button size="sm" variant="ghost" onClick={() => { setFeeLine(l.id); setFee(l.shippingFee); }}>
                {t('Edit shipping fee', 'تعديل رسوم الشحن')}
              </Button>
            )}
            {l.sourceChangedAt && (
              <Button
                size="sm"
                variant="ghost"
                disabled={!!reasonProblem(lineReason, true, isArabic) || run.isPending}
                onClick={() => run.mutate(() => SettlementsApi.applySourceChange(s.id, l.id, lineReason.trim()))}
              >
                {t('Apply source change', 'تطبيق تغيير المصدر')}
              </Button>
            )}
          </div>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <ListPageHeader
        title={`${s.number} · ${s.company?.name ?? ''}`}
        icon="fa-scale-balanced"
        subtitle={
          <span data-testid="settlement-status">
            {t(SETTLEMENT_STATUS_LABEL[s.status].en, SETTLEMENT_STATUS_LABEL[s.status].ar)}
            {s.paymentReference ? ` · ${t('Payment', 'الدفع')}: ${s.paymentReference}` : ''}
            {s.cancelReason ? ` · ${t('Reason', 'السبب')}: ${s.cancelReason}` : ''}
          </span>
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/finance/settlements" className="text-sm text-brand-600 underline">
          {t('All settlements', 'كل التسويات')}
        </Link>
        <Button
          size="sm"
          variant="secondary"
          data-testid="settlement-export"
          onClick={() =>
            SettlementsApi.exportFile(s.id, s.number).catch((err) =>
              toast.error(apiErrorMessage(err, t('The export failed.', 'فشل التصدير.'))),
            )
          }
        >
          {t('Export Excel', 'تصدير Excel')}
        </Button>
        <Link to={`/finance/settlements/${s.id}/print`} className="text-sm text-brand-600 underline" data-testid="settlement-print-link">
          {t('Printable view', 'نسخة للطباعة')}
        </Link>
      </div>

      <Card>
        <div className="grid grid-cols-2 gap-3 p-3 text-sm md:grid-cols-5">
          <div>{t('COD total', 'إجمالي التحصيل')}<div className="text-lg font-semibold">{s.codTotal}</div></div>
          <div>{t('Charges', 'الرسوم')}<div className="text-lg font-semibold">{s.chargesTotal}</div></div>
          <div>{t('Adjustments', 'التعديلات')}<div className="text-lg font-semibold">{s.adjustmentsTotal}</div></div>
          <div>{t('Net (client view)', 'الصافي (من جهة العميل)')}<div className="text-lg font-semibold" data-testid="settlement-net">{s.net}</div></div>
          <div className="md:col-span-1">
            {t('Result', 'النتيجة')}
            <div className="text-lg font-semibold" data-testid="settlement-owes">{adminOwesText(s.adminAmount, s.whoOwes, isArabic)}</div>
          </div>
        </div>
      </Card>

      {s.statement && (
        <Card>
          <div className="p-3">
            <SettlementStatementView statement={s.statement} isArabic={isArabic} />
          </div>
        </Card>
      )}

      {write && s.status === 'draft' && <LeftOutPanel settlementId={s.id} isArabic={isArabic} />}

      {write && s.status === 'draft' && <EligibleItemsPanel settlementId={s.id} isArabic={isArabic} onAdded={(d) => qc.setQueryData(['finance', 'settlements', id], d)} />}

      {write && (
        <Card>
          <div className="flex flex-wrap items-end gap-3 p-3">
            <label className="flex min-w-[16rem] flex-1 flex-col gap-1 text-sm">
              {can.reasonRequired
                ? t('Reason for line changes (required: the client sees this settlement)', 'سبب تعديل السطور (مطلوب: العميل يرى هذه التسوية)')
                : t('Reason for line changes (optional on a Draft)', 'سبب تعديل السطور (اختياري في المسودة)')}
              <input data-testid="settlement-line-reason" className={input} value={lineReason} onChange={(e) => setLineReason(e.target.value)} />
            </label>
            <Button variant="secondary" disabled={run.isPending} onClick={() => run.mutate(() => SettlementsApi.refresh(s.id))}>
              {t('Check sources', 'فحص المصادر')}
            </Button>
          </div>
          {feeLine && (
            <div className="flex flex-wrap items-end gap-3 border-t border-border-subtle p-3">
              <label className="flex flex-col gap-1 text-sm">
                {t('New shipping fee', 'رسوم الشحن الجديدة')}
                <input className={input} value={fee} onChange={(e) => setFee(e.target.value)} />
              </label>
              <Button
                disabled={!/^\d+(\.\d{1,2})?$/.test(fee.trim()) || !!reasonProblem(lineReason, true, isArabic) || run.isPending}
                title={reasonProblem(lineReason, true, isArabic) ?? undefined}
                onClick={() =>
                  run.mutate(async () => {
                    const r = await SettlementsApi.editShippingFee(s.id, feeLine, { shippingFee: fee.trim(), reason: lineReason.trim() });
                    setFeeLine(null);
                    return r;
                  })
                }
              >
                {t('Save shipping fee', 'حفظ رسوم الشحن')}
              </Button>
              <Button variant="ghost" onClick={() => setFeeLine(null)}>
                {t('Close', 'إغلاق')}
              </Button>
            </div>
          )}
        </Card>
      )}

      <DataTable columns={columns} rows={active} rowKey={(l) => l.id} empty={t('No lines yet.', 'لا توجد سطور بعد.')} />

      {write && (
        <Card>
          <div className="p-3 text-sm font-medium">
            {t('Custom line (+ Emdad owes the client, − the client owes Emdad)', 'سطر مخصص (+ إمداد تدين للعميل، − العميل يدين لإمداد)')}
          </div>
          <div className="flex flex-wrap items-end gap-3 px-3 pb-3">
            <label className="flex flex-col gap-1 text-sm">
              {t('Description', 'الوصف')}
              <input data-testid="settlement-custom-description" className={input} value={desc} onChange={(e) => setDesc(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {t('Amount', 'المبلغ')}
              <input data-testid="settlement-custom-amount" className={input} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="-10.00" />
            </label>
            <label className="flex min-w-[14rem] flex-1 flex-col gap-1 text-sm">
              {t('Reason', 'السبب')}
              <input data-testid="settlement-custom-reason" className={input} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <Button
              data-testid="settlement-custom-add"
              disabled={!!customProblem || run.isPending}
              title={customProblem ?? undefined}
              onClick={() =>
                run.mutate(async () => {
                  const r = await SettlementsApi.addCustomLine(s.id, { description: desc.trim(), amount: amount.trim(), reason: reason.trim() });
                  setDesc('');
                  setAmount('');
                  setReason('');
                  return r;
                })
              }
            >
              {t('Add line', 'إضافة سطر')}
            </Button>
          </div>
        </Card>
      )}

      {canWrite && (can.issue || can.settle || can.cancel) && (
        <Card>
          <div className="flex flex-wrap items-end gap-3 p-3">
            {can.issue && (
              <Button data-testid="settlement-issue" disabled={run.isPending || active.length === 0} onClick={() => run.mutate(() => SettlementsApi.issue(s.id))}>
                {t('Issue to the client', 'إصدار للعميل')}
              </Button>
            )}
            {can.settle && (
              <>
                <label className="flex flex-col gap-1 text-sm">
                  {t('Payment reference', 'مرجع الدفع')}
                  <input data-testid="settlement-payment-reference" className={input} value={reference} onChange={(e) => setReference(e.target.value)} />
                </label>
                <Button
                  data-testid="settlement-settle"
                  disabled={!reference.trim() || run.isPending}
                  onClick={() => run.mutate(() => SettlementsApi.settle(s.id, reference.trim()))}
                >
                  {t('Mark settled (final)', 'تأكيد التسديد (نهائي)')}
                </Button>
              </>
            )}
            {can.cancel && (
              <>
                <label className="flex flex-col gap-1 text-sm">
                  {t('Cancel reason', 'سبب الإلغاء')}
                  <input data-testid="settlement-cancel-reason" className={input} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
                </label>
                <Button
                  variant="danger"
                  data-testid="settlement-cancel"
                  disabled={!!reasonProblem(cancelReason, true, isArabic) || run.isPending}
                  onClick={() => run.mutate(() => SettlementsApi.cancel(s.id, cancelReason.trim()))}
                >
                  {t('Cancel settlement', 'إلغاء التسوية')}
                </Button>
              </>
            )}
          </div>
        </Card>
      )}

      {removed.length > 0 && (
        <Card>
          <div className="p-3 text-sm font-medium">{t('Removed lines', 'السطور المزالة')}</div>
          <ul className="px-3 pb-3 text-sm">
            {removed.map((l) => (
              <li key={l.id}>
                {l.description} · {l.net} {l.removeReason ? `· ${l.removeReason}` : ''}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <div className="p-3 text-sm font-medium">{t('History', 'السجل')}</div>
        <ul className="px-3 pb-3 text-sm" data-testid="settlement-history">
          {s.events.map((e) => (
            <li key={e.id}>
              {new Date(e.createdAt).toLocaleString()} · {SETTLEMENT_EVENT_LABEL[e.action] ?? e.action}
              {e.reason ? ` · ${e.reason}` : ''}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

/**
 * Items that can still go on this Draft (from the eligibility source). Until Milestone 10 part B
 * (FIN-0094) the source is empty, so this says so.
 */
function EligibleItemsPanel({
  settlementId,
  isArabic,
  onAdded,
}: {
  settlementId: string;
  isArabic: boolean;
  onAdded: (d: SettlementDetail) => void;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const toast = useToast();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const q = useQuery({ queryKey: ['finance', 'settlements', settlementId, 'eligible'], queryFn: () => SettlementsApi.eligible(settlementId) });
  const add = useMutation({
    mutationFn: () =>
      SettlementsApi.addItems(
        settlementId,
        (q.data ?? []).filter((i) => picked.has(i.sourceId)).map((i) => ({ sourceType: i.sourceType, sourceId: i.sourceId })),
      ),
    onSuccess: (d) => {
      setPicked(new Set());
      onAdded(d);
      void q.refetch();
      toast.success(t('Items added.', 'تمت إضافة العناصر.'));
    },
    onError: (err) => toast.error(apiErrorMessage(err, t('Could not add the items.', 'تعذرت إضافة العناصر.'))),
  });
  const items = q.data ?? [];
  return (
    <Card>
      <div className="p-3 text-sm" data-testid="settlement-eligible">
        <div className="mb-2 font-medium">{t('Items ready to settle', 'عناصر جاهزة للتسوية')}</div>
        {q.isLoading ? (
          t('Loading…', 'جارٍ التحميل…')
        ) : items.length === 0 ? (
          <div className="text-text-muted">{t('No eligible items for this client and period.', 'لا توجد عناصر مؤهلة لهذا العميل والفترة.')}</div>
        ) : (
          <>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-text-muted">
                  <th className="px-2 py-1 text-start">
                    <input
                      type="checkbox"
                      aria-label={t('Select all', 'تحديد الكل')}
                      data-testid="settlement-eligible-all"
                      checked={picked.size === items.length}
                      onChange={(e) => setPicked(e.target.checked ? new Set(items.map((i) => i.sourceId)) : new Set())}
                    />
                  </th>
                  <th className="px-2 py-1 text-start">{t('Item', 'العنصر')}</th>
                  <th className="px-2 py-1 text-end">{t('COD', 'التحصيل')}</th>
                  <th className="px-2 py-1 text-end">{t('Fulfillment', 'التجهيز')}</th>
                  <th className="px-2 py-1 text-end">{t('Shipping', 'الشحن')}</th>
                  <th className="px-2 py-1 text-end">{t('COD fee', 'رسوم التحصيل')}</th>
                  <th className="px-2 py-1 text-end">{t('Subscription', 'الاشتراك')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => {
                  const noPrice = i.ruleSnapshot?.flags?.includes('fee_not_fixed');
                  const cell = (v: string | number | undefined) => (v == null ? '—' : Number(v).toFixed(2));
                  return (
                    <tr key={i.sourceId} data-testid="settlement-eligible-row" className={noPrice ? 'bg-amber-50' : undefined}>
                      <td className="px-2 py-1">
                        <input
                          type="checkbox"
                          aria-label={i.description}
                          checked={picked.has(i.sourceId)}
                          onChange={(e) => {
                            const next = new Set(picked);
                            if (e.target.checked) next.add(i.sourceId);
                            else next.delete(i.sourceId);
                            setPicked(next);
                          }}
                        />
                      </td>
                      <td className="px-2 py-1">
                        {i.description}
                        {noPrice && (
                          <div className="text-xs text-amber-800">
                            {t('Fee not fixed: left out by the builder; added at 0 if you add it', 'الرسوم غير مثبتة: لا يضيفها البناء؛ تضاف بقيمة 0 إن أضفتها')}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-1 text-end tabular-nums">{cell(i.codAmount)}</td>
                      <td className="px-2 py-1 text-end tabular-nums">{cell(i.fulfillmentFee)}</td>
                      <td className="px-2 py-1 text-end tabular-nums">{cell(i.shippingFee)}</td>
                      <td className="px-2 py-1 text-end tabular-nums">{cell(i.codFee)}</td>
                      <td className="px-2 py-1 text-end tabular-nums">{cell(i.subscriptionFee)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Button className="mt-2" size="sm" data-testid="settlement-eligible-add" disabled={picked.size === 0 || add.isPending} onClick={() => add.mutate()}>
              {t('Add selected', 'إضافة المحدد')}
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}

/** D-111: orders the plan has no rule for are never eligible; they are listed here so nothing is silent. */
function LeftOutPanel({ settlementId, isArabic }: { settlementId: string; isArabic: boolean }) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const q = useQuery({ queryKey: ['finance', 'settlements', settlementId, 'left-out'], queryFn: () => SettlementsApi.leftOut(settlementId) });
  const items = q.data ?? [];
  if (!items.length) return null;
  return (
    <Card>
      <div className="p-3 text-sm" data-testid="settlement-left-out">
        <div className="mb-2 font-medium text-amber-800">
          {t(`${items.length} order(s) left out: fee missing`, `استُبعد ${items.length} طلب: الرسوم مفقودة`)}
        </div>
        <ul className="space-y-1">
          {items.map((i) => (
            <li key={i.sourceId}>
              {i.description} · {t(i.reason.en, i.reason.ar)}
            </li>
          ))}
        </ul>
        <Link to="/finance/needs-attention" className="mt-2 inline-block text-brand-600 underline" data-testid="settlement-left-out-link">
          {t('Open Needs attention', 'فتح يحتاج انتباه')}
        </Link>
      </div>
    </Card>
  );
}
