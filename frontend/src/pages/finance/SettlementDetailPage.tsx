import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { IssueSettlementModal } from '../../components/finance/IssueSettlementModal';
import { LineAmountsModal } from '../../components/finance/LineAmountsModal';
import { SettlementRateBox } from '../../components/finance/SettlementRateBox';
import { SettlementRateNote } from '../../components/finance/SettlementRateNote';
import { SettlementStatementView } from '../../components/finance/SettlementStatementView';
import { SettlementTotals } from '../../components/finance/SettlementTotals';
import { Link, useParams } from 'react-router-dom';

import { Card, ListPageHeader } from '@ds';

import { moneyText } from '../../../../shared/lib/money-text';
import { SettlementsApi, type SettlementCurrency, type SettlementDetail } from '../../api/settlements';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../../components/Button';
import { useToast } from '../../components/ToastProvider';
import {
  currencyPaidEventText,
  losesTypedAmounts,
  reasonProblem,
  SETTLEMENT_EVENT_LABEL,
  settlementActions,
  settlementPaymentText,
  settlementStatusText,
  signedAmountProblem,
  specialRateEventText,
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
  const [customCurrency, setCustomCurrency] = useState<SettlementCurrency | ''>('');
  const [lineReason, setLineReason] = useState('');
  const [reference, setReference] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  // D-143: the line whose amounts are being edited (modal).
  const [amountsLine, setAmountsLine] = useState<string | null>(null);

  const saved = (data: SettlementDetail) => {
    qc.setQueryData(['finance', 'settlements', id], data);
    void qc.invalidateQueries({ queryKey: ['finance', 'settlements'] });
    toast.success(t('Saved.', 'تم الحفظ.'));
  };
  const refused = (err: unknown) => {
    toast.error(apiErrorMessage(err, t('The change was refused.', 'تم رفض التغيير.')));
    // D-173: a refusal can mark the line whose order changed; the page shows it without a reload.
    void qc.invalidateQueries({ queryKey: ['finance', 'settlements', id], exact: true });
  };
  const run = useMutation({ mutationFn: (fn: () => Promise<SettlementDetail>) => fn(), onSuccess: saved, onError: refused });

  // D-173: the window that shows the rate and the amount before issuing. `changed`: why it asks a second time.
  const [issueWindow, setIssueWindow] = useState<{ changed: string | null } | null>(null);
  const issue = useMutation({
    mutationFn: async (seen: { expectedNetSyp: string; expectedRate: string }) => {
      try {
        return { data: await SettlementsApi.issue(id, seen), changed: null };
      } catch (err) {
        if ((err as { code?: string }).code !== 'SETTLEMENT_RATE_CHANGED') throw err;
        return { data: await SettlementsApi.refresh(id), changed: apiErrorMessage(err, t('The amount changed.', 'تغيّر المبلغ.')) };
      }
    },
    onSuccess: ({ data, changed }) => {
      if (changed) {
        qc.setQueryData(['finance', 'settlements', id], data);
        setIssueWindow({ changed });
      } else {
        setIssueWindow(null);
        saved(data);
      }
    },
    onError: (err) => {
      setIssueWindow(null);
      refused(err);
    },
  });

  // D-172: a draft follows the exchange rate. Reading never writes, so the page asks for it, once per new rate.
  const followRate = useMutation({
    mutationFn: () => SettlementsApi.refresh(id),
    onSuccess: (data) => qc.setQueryData(['finance', 'settlements', id], data),
    onError: (err) => toast.error(apiErrorMessage(err, t('The amounts could not be counted at the new exchange rate.', 'تعذر حساب المبالغ على سعر الصرف الجديد.'))),
  });
  const newRate = canWrite && s?.rate?.moved ? s.rate.now : null;
  const askedFor = useRef<string | null>(null);
  const { mutate: countAgain } = followRate;
  useEffect(() => {
    if (!newRate || askedFor.current === newRate) return;
    askedFor.current = newRate;
    countAgain();
  }, [newRate, countAgain]);

  // D-174: without a global rate only this list knows that SYP orders wait, so it decides whether the box shows.
  const isSuperAdmin = user?.role === 'super_admin';
  const leftOut = useQuery({
    queryKey: ['finance', 'settlements', id, 'left-out'],
    queryFn: () => SettlementsApi.leftOut(id),
    enabled: isSuperAdmin && s?.status === 'draft' && !s.rateChoice,
  });

  if (q.isLoading) return <div className="p-4">{t('Loading…', 'جارٍ التحميل…')}</div>;
  if (!s) return <div className="p-4">{t('Settlement not found.', 'التسوية غير موجودة.')}</div>;

  const can = settlementActions(s.status);
  const write = canWrite && can.editLines;
  const active = s.lines.filter((l) => !l.removedAt);
  const removed = s.lines.filter((l) => l.removedAt);
  const paymentText = settlementPaymentText(s);
  // D-176: a custom line has the one open currency; with two of them the person chooses.
  const openCurrencies = s.parts.filter((p) => !p.payment).map((p) => p.currency);
  const asksCurrency = openCurrencies.length > 1;
  const lineCurrency = asksCurrency ? customCurrency : openCurrencies[0] ?? 'USD';
  const customProblem = !lineCurrency
    ? t('Choose SYP or dollars.', 'اختر الليرة السورية أو الدولار.')
    : !desc.trim()
    ? t('Describe the line.', 'صف السطر.')
    : signedAmountProblem(amount, isArabic, lineCurrency) ?? reasonProblem(reason, true, isArabic);
  const lineReasonProblem = reasonProblem(lineReason, can.reasonRequired, isArabic);

  // Owner request (2026-12-07): the old mixed line table is gone; the draft line buttons sit on the rows of
  // the per-type tables instead (same buttons, same rules).
  const hasLira = s.parts.some((p) => p.currency !== 'USD');
  const fileNotReady = hasLira ? t('Not ready yet for a settlement with SYP orders.', 'غير جاهز بعد لتسوية فيها طلبات بالليرة السورية.') : undefined;
  const lineById = new Map(s.lines.map((l) => [l.id, l] as const));
  const lineActions = (row: { id: string }) => {
    const l = lineById.get(row.id);
    if (!l) return null;
    return (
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
            <Button
              size="sm"
              variant="secondary"
              data-testid="settlement-line-edit-amounts"
              disabled={run.isPending}
              onClick={() => setAmountsLine(l.id)}
            >
              {t('Edit amounts', 'تعديل المبالغ')}
            </Button>
            {l.sourceChangedAt && (
              <Button
                size="sm"
                variant="secondary"
                disabled={!!reasonProblem(lineReason, true, isArabic) || run.isPending}
                onClick={() => run.mutate(() => SettlementsApi.applySourceChange(s.id, l.id, lineReason.trim()))}
              >
                {t('Apply source change', 'تطبيق تغيير المصدر')}
              </Button>
            )}
          </div>
        ) : null
    );
  };

  return (
    <div className="space-y-4">
      <ListPageHeader
        title={`${s.number} · ${s.company?.name ?? ''}`}
        icon="fa-scale-balanced"
        subtitle={
          <span data-testid="settlement-status">
            {settlementStatusText(s, isArabic)}
            {paymentText ? ` · ${t('Payment', 'الدفع')}: ${paymentText}` : ''}
            {s.cancelReason ? ` · ${t('Reason', 'السبب')}: ${s.cancelReason}` : ''}
          </span>
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/finance/settlements" className="text-sm text-brand-600 underline">
          {t('All settlements', 'كل التسويات')}
        </Link>
        <Button
          disabled={hasLira}
          title={fileNotReady}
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
        <Link to={`/finance/settlements/${s.id}/print`} className="ed-btn ed-btn-sm" data-testid="settlement-print-link">
          {t('Print Emdad copy', 'طباعة نسخة إمداد')}
        </Link>
        {hasLira ? (
          <Button size="sm" variant="secondary" disabled title={fileNotReady}>
            {t('Print client copy', 'طباعة نسخة العميل')}
          </Button>
        ) : (
          <Link to={`/finance/settlements/${s.id}/print?copy=client`} className="ed-btn ed-btn-sm" data-testid="settlement-print-client-link">
            {t('Print client copy', 'طباعة نسخة العميل')}
          </Link>
        )}
      </div>

      {s.status === 'draft' && (s.rateChoice || leftOut.data?.some((i) => i.code === 'no_rate')) ? (
        <SettlementRateBox
          settlement={s}
          canEdit={isSuperAdmin}
          canAdd={canWrite}
          counted={followRate.isSuccess}
          isArabic={isArabic}
          onSaved={saved}
          onRefused={refused}
        />
      ) : (
        s.rate && <SettlementRateNote rate={s.rate} open={s.status === 'draft'} counted={followRate.isSuccess} isArabic={isArabic} />
      )}

      <SettlementTotals
        settlement={s}
        isArabic={isArabic}
        pending={run.isPending}
        onPay={canWrite && can.settle ? (currency, paid) => run.mutate(() => SettlementsApi.settle(s.id, paid, currency)) : undefined}
        statement={(statement, part) => (
          <SettlementStatementView
            statement={statement}
            currency={part?.currency}
            dollars={part?.feesUsd && { total: part.feesUsd, ofLine: (lineId) => lineById.get(lineId)?.feesUsd }}
            isArabic={isArabic}
            lineActions={write && !part?.payment ? lineActions : undefined}
          />
        )}
      />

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
        </Card>
      )}

      {write && amountsLine && lineById.get(amountsLine) && (
        <LineAmountsModal
          key={amountsLine}
          line={lineById.get(amountsLine)!}
          isArabic={isArabic}
          pending={run.isPending}
          showCarrierCost={isSuperAdmin || lineById.get(amountsLine)!.currency !== 'SYP_NEW'}
          onClose={() => setAmountsLine(null)}
          onSave={async (body) => {
            try {
              await run.mutateAsync(() => SettlementsApi.editAmounts(s.id, amountsLine, body));
              setAmountsLine(null);
            } catch (err) {
              throw new Error(apiErrorMessage(err, t('The change was refused.', 'تم رفض التغيير.')));
            }
          }}
        />
      )}

      {canWrite && can.issue && issueWindow && s.rate && (
        <IssueSettlementModal
          parts={s.parts}
          rate={s.rate}
          changed={issueWindow.changed}
          pending={issue.isPending}
          isArabic={isArabic}
          onClose={() => setIssueWindow(null)}
          onIssue={() => issue.mutate({ expectedNetSyp: s.parts.find((p) => p.currency === 'SYP_NEW')!.net, expectedRate: s.rate!.newSypPerUsd })}
        />
      )}

      {active.length === 0 && <div className="p-3 text-sm text-text-muted">{t('No lines yet.', 'لا توجد سطور بعد.')}</div>}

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
              {!hasLira || !lineCurrency
                ? t('Amount', 'المبلغ')
                : lineCurrency === 'SYP_NEW'
                ? t('Amount (SYP)', 'المبلغ (ل.س)')
                : t('Amount (USD)', 'المبلغ (دولار)')}
              <input data-testid="settlement-custom-amount" className={input} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={lineCurrency === 'SYP_NEW' ? '-500' : '-10.00'} />
            </label>
            {asksCurrency && (
              <label className="flex flex-col gap-1 text-sm">
                {t('Currency', 'العملة')}
                <select
                  data-testid="settlement-custom-currency"
                  className={input}
                  value={customCurrency === 'SYP_NEW' ? 'SYP' : customCurrency}
                  onChange={(e) => setCustomCurrency(e.target.value === 'SYP' ? 'SYP_NEW' : e.target.value === 'USD' ? 'USD' : '')}
                >
                  <option value="">{t('Choose', 'اختر')}</option>
                  <option value="SYP">{t('SYP', 'ل.س')}</option>
                  <option value="USD">{t('USD', 'دولار')}</option>
                </select>
              </label>
            )}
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
                  const r = await SettlementsApi.addCustomLine(s.id, {
                    description: desc.trim(),
                    amount: amount.trim(),
                    reason: reason.trim(),
                    ...(hasLira ? { currency: lineCurrency === 'SYP_NEW' ? ('SYP' as const) : ('USD' as const) } : {}),
                  });
                  setCustomCurrency('');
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
              <Button
                data-testid="settlement-issue"
                disabled={run.isPending || followRate.isPending || active.length === 0}
                onClick={() => (s.rate ? setIssueWindow({ changed: null }) : run.mutate(() => SettlementsApi.issue(s.id)))}
              >
                {t('Issue to the client', 'إصدار للعميل')}
              </Button>
            )}
            {can.settle && s.parts.length <= 1 && (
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
                  {s.ownSypPerUsd && (
                    <span className="text-xs text-text-muted">
                      {t('A new settlement starts with the global exchange rate.', 'تبدأ التسوية الجديدة بسعر الصرف العام.')}
                    </span>
                  )}
                  {active.some(losesTypedAmounts) && (
                    <span className="text-xs text-text-muted">
                      {t('The fees typed by hand on this settlement are lost.', 'تضيع الرسوم المكتوبة يدوياً في هذه التسوية.')}
                    </span>
                  )}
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
                {l.description} · {l.currency === 'SYP_NEW' ? moneyText(l.net, l.currency, isArabic ? 'ar' : 'en') : l.net} {l.removeReason ? `· ${l.removeReason}` : ''}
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
              {new Date(e.createdAt).toLocaleString()} · {specialRateEventText(e, isArabic) ?? currencyPaidEventText(e, isArabic) ?? SETTLEMENT_EVENT_LABEL[e.action] ?? e.action}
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
            <table className="ed-table ed-table-legacy">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label={t('Select all', 'تحديد الكل')}
                      data-testid="settlement-eligible-all"
                      checked={picked.size === items.length}
                      onChange={(e) => setPicked(e.target.checked ? new Set(items.map((i) => i.sourceId)) : new Set())}
                    />
                  </th>
                  <th>{t('Item', 'العنصر')}</th>
                  <th className="ed-right ed-num">{t('COD', 'التحصيل')}</th>
                  <th className="ed-right ed-num">{t('Fulfillment', 'التجهيز')}</th>
                  <th className="ed-right ed-num">{t('Shipping', 'الشحن')}</th>
                  <th className="ed-right ed-num">{t('COD fee', 'رسوم التحصيل')}</th>
                  <th className="ed-right ed-num">{t('Subscription', 'الاشتراك')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => {
                  const noPrice = i.ruleSnapshot?.flags?.includes('fee_not_fixed');
                  const correctedBefore = i.ruleSnapshot?.flags?.includes('cod_corrected_before');
                  const cell = (v: string | number | undefined) =>
                    v == null ? '—' : i.currency === 'SYP_NEW' ? moneyText(v, i.currency, isArabic ? 'ar' : 'en') : Number(v).toFixed(2);
                  return (
                    <tr key={i.sourceId} data-testid="settlement-eligible-row" className={noPrice || correctedBefore ? 'bg-amber-50 dark:bg-amber-900/30' : undefined}>
                      <td>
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
                      <td>
                        {i.description}
                        {i.lateCod && (
                          <div className="text-xs text-text-muted">
                            {t(
                              `Delivered after its return: ${i.lateCod.settlementNumber} already charged its other fees`,
                              `سُلّم بعد إرجاعه: رسومه الأخرى محتسبة في ${i.lateCod.settlementNumber}`,
                            )}
                          </div>
                        )}
                        {correctedBefore && (
                          <div className="text-xs text-status-warning-fg">
                            {t(
                              'Corrected by hand before: left out by the builder. Add it only if its COD was not paid yet',
                              'صُحّح يدوياً من قبل: لا يضيفه البناء. أضفه فقط إذا لم يُدفع تحصيله بعد',
                            )}
                          </div>
                        )}
                        {noPrice && (
                          <div className="text-xs text-status-warning-fg">
                            {t('Fee not fixed: left out by the builder; added at 0 if you add it', 'الرسوم غير مثبتة: لا يضيفها البناء؛ تضاف بقيمة 0 إن أضفتها')}
                          </div>
                        )}
                      </td>
                      <td className="ed-right ed-num tabular-nums">{cell(i.codAmount)}</td>
                      <td className="ed-right ed-num tabular-nums">{cell(i.fulfillmentFee)}</td>
                      <td className="ed-right ed-num tabular-nums">{cell(i.shippingFee)}</td>
                      <td className="ed-right ed-num tabular-nums">{cell(i.codFee)}</td>
                      <td className="ed-right ed-num tabular-nums">{cell(i.subscriptionFee)}</td>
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

/** Orders that no settlement takes by itself (D-111, D-171), each with its reason, so nothing is silent. */
function LeftOutPanel({ settlementId, isArabic }: { settlementId: string; isArabic: boolean }) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const q = useQuery({ queryKey: ['finance', 'settlements', settlementId, 'left-out'], queryFn: () => SettlementsApi.leftOut(settlementId) });
  const items = q.data ?? [];
  if (!items.length) return null;
  const feeMissing = items.filter((i) => i.code === 'fee_rule_missing').length;
  return (
    <Card>
      <div className="p-3 text-sm" data-testid="settlement-left-out">
        <div className="mb-2 font-medium text-status-warning-fg">
          {feeMissing === items.length
            ? t(`${items.length} order(s) left out: fee missing`, `استُبعد ${items.length} طلب: الرسوم مفقودة`)
            : t(`${items.length} order(s) left out`, `استُبعد ${items.length} طلب`)}
        </div>
        <ul className="space-y-1">
          {items.map((i) => (
            <li key={i.sourceId}>
              {i.description} · {t(i.reason.en, i.reason.ar)}
            </li>
          ))}
        </ul>
        {feeMissing > 0 && (
          <Link to="/finance/needs-attention" className="mt-2 inline-block text-brand-600 underline" data-testid="settlement-left-out-link">
            {t('Open Needs attention', 'فتح يحتاج انتباه')}
          </Link>
        )}
      </div>
    </Card>
  );
}
