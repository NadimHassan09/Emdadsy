import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Alert, Badge, Card, Skeleton } from '@ds';

import { SettlementsApi, type SettlementDetail, type SettlementLine } from '../../api/settlements';
import { AdminListPageShell } from '../../components/AdminListPageShell';
import { Button } from '../../components/Button';
import { DataTable, type Column } from '../../components/DataTable';
import { FinanceNav } from '../../components/finance/FinanceNav';
import {
  attentionReasonText,
  KpiCard,
  SettlementStatusBadge,
  useFinanceLabels,
  usd,
} from '../../components/finance/finance-ui';
import { Modal } from '../../components/Modal';
import { SelectField } from '../../components/SelectField';
import { TextField } from '../../components/TextField';
import { useToast } from '../../components/ToastProvider';
import { useAuth } from '../../auth/AuthContext';
import { settlementRowTone, summaryMatchesLines } from '../../lib/settlement-view';

type Dialog =
  | { type: 'settle' }
  | { type: 'reverse' }
  | { type: 'cancel' }
  | { type: 'delete' }
  | { type: 'custom' }
  | { type: 'edit'; line: SettlementLine }
  | null;

const TONE_CLASS = {
  danger: 'bg-red-50 dark:bg-red-950/30',
  warning: 'bg-amber-50 dark:bg-amber-950/30',
  none: '',
};

export function SettlementDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const { L, t, isArabic } = useFinanceLabels();
  const canManage = user?.role === 'super_admin' || user?.role === 'finance';
  const [dialog, setDialog] = useState<Dialog>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [settleKey] = useState(() => crypto.randomUUID());

  const query = useQuery({ queryKey: ['settlements', id], queryFn: () => SettlementsApi.get(id), enabled: !!id });
  const history = useQuery({ queryKey: ['settlements', id, 'history'], queryFn: () => SettlementsApi.history(id), enabled: !!id });

  const done = (s?: SettlementDetail | void) => {
    if (s) qc.setQueryData(['settlements', id], s);
    void qc.invalidateQueries({ queryKey: ['settlements'] });
    setDialog(null);
    setForm({});
  };
  const run = useMutation({
    mutationFn: (fn: () => Promise<SettlementDetail | void>) => fn(),
    onSuccess: (s) => done(s),
    onError: (err: Error) => toast.error(err.message),
  });

  const s = query.data;
  if (query.isLoading) return <Skeleton className="h-64 w-full" />;
  if (query.error || !s) {
    return <Alert variant="error" title={(query.error as Error)?.message ?? t('Settlement not found.', 'التسوية غير موجودة.')} />;
  }

  const isDraft = s.status === 'draft';
  const editable = canManage && isDraft;
  const oms = s.lines.filter((l) => l.kind === 'oms');
  const other = s.lines.filter((l) => ['inbound', 'outbound', 'subscription', 'custom', 'carry_forward'].includes(l.kind));
  const corrections = s.lines.filter((l) => l.kind === 'correction');
  const net = Number(s.summary.net);
  const totalsOk = summaryMatchesLines(s.summary, s.lines);

  const flagBadges = (l: SettlementLine) => (
    <div className="flex flex-wrap gap-1">
      {l.flags?.includes('missing_shipping_fee') ? <Badge tone="warning">{L('missingShippingFee')}</Badge> : null}
      {l.flags?.includes('changed_since_draft') ? <Badge tone="danger">{L('changedSinceDraft')}</Badge> : null}
      {l.flags?.includes('shipping_loss') ? <Badge tone="danger">{L('shippingLoss')}</Badge> : null}
      {l.preCutover ? <Badge tone="neutral">{L('preCutover')}</Badge> : null}
      {l.basis === 'returned' ? <Badge tone="info">{t('Returned', 'مرتجع')}</Badge> : null}
      {l.basis === 'prepaid' ? <Badge tone="info">{t('Prepaid', 'مدفوع مسبقاً')}</Badge> : null}
    </div>
  );

  const lineActions = (l: SettlementLine, opts: { edit?: boolean; refresh?: boolean }) =>
    editable ? (
      <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
        {opts.edit ? (
          <Button size="sm" variant="ghost" onClick={() => setDialog({ type: 'edit', line: l })}>
            {L('edit')}
          </Button>
        ) : null}
        {opts.refresh ? (
          <Button size="sm" variant="ghost" onClick={() => run.mutate(() => SettlementsApi.refreshLine(s.id, l.id))}>
            {L('refresh')}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={() => run.mutate(() => SettlementsApi.removeLine(s.id, l.id))}>
          {L('remove')}
        </Button>
      </div>
    ) : null;

  const omsColumns: Column<SettlementLine>[] = [
    { header: L('order'), accessor: (l) => <span className="font-mono">{l.orderNumber ?? '—'}</span> },
    { header: L('cod'), accessor: (l) => usd(l.cod), className: 'text-end tabular-nums' },
    { header: L('codFee'), accessor: (l) => usd(l.codFee), className: 'text-end tabular-nums' },
    { header: L('fulfillmentFee'), accessor: (l) => usd(l.fulfillmentFee), className: 'text-end tabular-nums' },
    {
      header: L('shippingFee'),
      accessor: (l) => (
        <span title={l.shippingFeeAdjustment ? `${l.shippingFeeAdjustment.from ?? '—'} → ${l.shippingFeeAdjustment.to}: ${l.shippingFeeAdjustment.reason}` : undefined}>
          {usd(l.shippingFee)}
          {l.shippingFeeAdjustment ? ' *' : ''}
        </span>
      ),
      className: 'text-end tabular-nums',
    },
    {
      header: L('carrierCost'),
      accessor: (l) => (
        <span title={l.carrierCostOriginal ? `${l.carrierCostOriginal} ${l.carrierCostCurrency ?? ''} · ${l.carrierName ?? ''}` : undefined}>
          {usd(l.carrierCostUsd)}
        </span>
      ),
      className: 'text-end tabular-nums',
    },
    { header: L('margin'), accessor: (l) => usd(l.shippingMargin), className: 'text-end tabular-nums' },
    { header: L('net'), accessor: (l) => <strong>{usd(l.net)}</strong>, className: 'text-end tabular-nums' },
    { header: '', accessor: flagBadges },
    { header: '', accessor: (l) => lineActions(l, { edit: true, refresh: true }) },
  ];

  const kindLabel = (l: SettlementLine) =>
    ({
      inbound: L('inboundFees'),
      outbound: L('outboundFees'),
      subscription: L('subscription'),
      custom: L('custom'),
      carry_forward: L('carriedForward'),
    })[l.kind as 'inbound'] ?? l.kind;

  const otherColumns: Column<SettlementLine>[] = [
    { header: t('Type', 'النوع'), accessor: kindLabel },
    {
      header: t('Description', 'الوصف'),
      accessor: (l) => (
        <div>
          <div>{l.title ?? l.orderNumber ?? '—'}</div>
          {l.description ? <div className="text-xs text-text-muted">{l.description}</div> : null}
          {l.kind === 'custom' && l.reason ? <div className="text-xs text-text-muted">{L('reason')}: {l.reason}</div> : null}
        </div>
      ),
    },
    { header: L('amount'), accessor: (l) => usd(l.amount ?? (l.fulfillmentFee ? -Number(l.fulfillmentFee) : null)), className: 'text-end tabular-nums' },
    { header: L('net'), accessor: (l) => <strong>{usd(l.net)}</strong>, className: 'text-end tabular-nums' },
    { header: '', accessor: (l) => lineActions(l, { edit: l.kind !== 'subscription' && l.kind !== 'custom' && l.kind !== 'carry_forward', refresh: l.kind === 'subscription' }) },
  ];

  const correctionColumns: Column<SettlementLine>[] = [
    { header: L('order'), accessor: (l) => <span className="font-mono">{l.orderNumber ?? '—'}</span> },
    {
      header: t('Corrects', 'يصحّح'),
      accessor: (l) =>
        l.referenceSettlementId ? <Link to={`/finance/settlements/${l.referenceSettlementId}`}>{l.referenceSettlementNumber}</Link> : '—',
    },
    { header: L('reason'), accessor: (l) => l.reason ?? '—' },
    { header: L('cod'), accessor: (l) => usd(l.cod), className: 'text-end tabular-nums' },
    { header: L('codFee'), accessor: (l) => usd(l.codFee), className: 'text-end tabular-nums' },
    { header: L('fulfillmentFee'), accessor: (l) => usd(l.fulfillmentFee), className: 'text-end tabular-nums' },
    { header: L('shippingFee'), accessor: (l) => usd(l.shippingFee), className: 'text-end tabular-nums' },
    { header: L('net'), accessor: (l) => <strong>{usd(l.net)}</strong>, className: 'text-end tabular-nums' },
    { header: '', accessor: (l) => lineActions(l, { refresh: true }) },
  ];

  const actions: ReactNode = canManage ? (
    <div className="flex flex-wrap gap-2">
      {isDraft ? (
        <>
          <Button variant="secondary" onClick={() => setDialog({ type: 'custom' })}>{L('addCustomLine')}</Button>
          <Button variant="danger" onClick={() => setDialog({ type: 'delete' })}>{L('deleteDraft')}</Button>
          <Button variant="brand" loading={run.isPending} onClick={() => run.mutate(() => SettlementsApi.issue(s.id))}>
            {L('issue')}
          </Button>
        </>
      ) : null}
      {s.status === 'issued' ? (
        <>
          <Button variant="danger" onClick={() => setDialog({ type: 'cancel' })}>{L('cancel')}</Button>
          <Button variant="brand" onClick={() => setDialog({ type: 'settle' })}>{L('settle')}</Button>
        </>
      ) : null}
      {s.status === 'settled' ? (
        <Button variant="danger" onClick={() => setDialog({ type: 'reverse' })}>{L('reverse')}</Button>
      ) : null}
    </div>
  ) : null;

  const field = (key: string, label: string, opts: { type?: string; required?: boolean } = {}) => (
    <TextField
      label={label}
      required={opts.required}
      type={opts.type}
      value={form[key] ?? ''}
      onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
    />
  );

  const dialogBody = (): { title: string; body: ReactNode; confirm: () => void; danger?: boolean } | null => {
    if (!dialog) return null;
    switch (dialog.type) {
      case 'settle':
        return {
          title: L('settle'),
          body: (
            <div className="space-y-3">
              <Alert variant="warning" title={L('settleWarning')} />
              {net < 0 ? (
                <SelectField
                  label={L('negativeNetChoice')}
                  required
                  value={form.negativeHandling ?? ''}
                  onChange={(e) => setForm((f) => ({ ...f, negativeHandling: e.target.value }))}
                  options={[
                    { value: '', label: t('Choose', 'اختر') },
                    { value: 'collected', label: L('collected') },
                    { value: 'carry_forward', label: L('carryForward') },
                  ]}
                />
              ) : null}
              {field('reference', L('reference'), { required: true })}
              {field('reason', L('reason'), { required: true })}
            </div>
          ),
          confirm: () =>
            run.mutate(() =>
              SettlementsApi.settle(s.id, {
                reference: form.reference ?? '',
                reason: form.reason ?? '',
                negativeHandling: (form.negativeHandling || undefined) as 'collected' | 'carry_forward' | undefined,
                idempotencyKey: settleKey,
              }),
            ),
        };
      case 'reverse':
        return {
          title: L('reverse'),
          danger: true,
          body: (
            <div className="space-y-3">
              <Alert variant="warning" title={L('reverseWarning')} />
              {field('reason', L('reason'), { required: true })}
            </div>
          ),
          confirm: () => run.mutate(() => SettlementsApi.reverse(s.id, form.reason ?? '')),
        };
      case 'cancel':
        return {
          title: L('cancel'),
          danger: true,
          body: (
            <div className="space-y-3">
              <p className="text-sm text-text-muted">
                {t('The client will see this settlement as cancelled. Its orders and fees become free for a new settlement.', 'سيرى العميل هذه التسوية ملغاة. ستصبح طلباتها ورسومها متاحة لتسوية جديدة.')}
              </p>
              {field('reason', L('reason'), { required: true })}
            </div>
          ),
          confirm: () => run.mutate(() => SettlementsApi.cancel(s.id, form.reason ?? '')),
        };
      case 'delete':
        return {
          title: L('deleteDraft'),
          danger: true,
          body: <p className="text-sm">{t('Delete this draft? Its orders and fees become free again.', 'حذف هذه المسودة؟ ستصبح طلباتها ورسومها متاحة مجدداً.')}</p>,
          confirm: () =>
            run.mutate(async () => {
              await SettlementsApi.deleteDraft(s.id);
              navigate('/finance/settlements');
            }),
        };
      case 'custom':
        return {
          title: L('addCustomLine'),
          body: (
            <div className="space-y-3">
              {field('title', t('Title', 'العنوان'), { required: true })}
              {field('description', t('Description (shown to the client)', 'الوصف (يظهر للعميل)'))}
              {field('amount', t('Amount (negative = charge to the client)', 'المبلغ (سالب = رسوم على العميل)'), { type: 'number', required: true })}
              {field('reason', L('reason'), { required: true })}
            </div>
          ),
          confirm: () =>
            run.mutate(() =>
              SettlementsApi.addCustomLine(s.id, {
                title: form.title ?? '',
                description: form.description || undefined,
                amount: Number(form.amount),
                reason: form.reason ?? '',
              }),
            ),
        };
      case 'edit': {
        const fields = dialog.line.kind === 'oms' ? (['codFee', 'fulfillmentFee', 'shippingFee'] as const) : (['fulfillmentFee'] as const);
        return {
          title: `${L('edit')} ${dialog.line.orderNumber ?? ''}`,
          body: (
            <div className="space-y-3">
              <SelectField
                label={t('Field', 'الحقل')}
                required
                value={form.field ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, field: e.target.value }))}
                options={[{ value: '', label: t('Choose', 'اختر') }, ...fields.map((f) => ({ value: f, label: L(f) }))]}
              />
              {field('amount', L('amount'), { type: 'number', required: true })}
              {field('reason', L('reason'), { required: true })}
            </div>
          ),
          confirm: () =>
            run.mutate(() =>
              SettlementsApi.editLine(s.id, dialog.line.id, {
                field: form.field as 'codFee' | 'fulfillmentFee' | 'shippingFee',
                amount: Number(form.amount),
                reason: form.reason ?? '',
              }),
            ),
        };
      }
    }
  };
  const d = dialogBody();

  return (
    <AdminListPageShell
      icon="Reports"
      title={
        <span className="flex flex-wrap items-center gap-3">
          <span className="font-mono">{s.number}</span>
          <SettlementStatusBadge status={s.status} />
        </span>
      }
      subtitle={s.companyName}
      actions={actions}
      isArabic={isArabic}
      showSectionNav={false}
    >
      <FinanceNav />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <KpiCard title={L('totalCod')} value={usd(s.summary.totalCod)} />
        <KpiCard title={L('totalFees')} value={usd(s.summary.totalFees)} />
        <KpiCard title={L('net')} value={usd(s.summary.net)} tone={net < 0 ? 'danger' : 'success'} sub={net < 0 ? t('The client owes Emdad', 'العميل مدين لإمداد') : t('Emdad pays the client', 'إمداد تدفع للعميل')} />
        <KpiCard title={L('carrierCost')} value={usd(s.summary.carrierCostsUsd)} sub={s.summary.carrierCostMissing ? t(`${s.summary.carrierCostMissing} missing`, `${s.summary.carrierCostMissing} غير معروف`) : undefined} />
        <KpiCard title={L('margin')} value={usd(s.summary.shippingMarginUsd)} tone={Number(s.summary.shippingMarginUsd) < 0 ? 'danger' : 'default'} />
      </div>

      {!totalsOk ? <Alert variant="error" title={t('The totals do not match the lines. Refresh the page; if it persists, report it.', 'الإجماليات لا تطابق البنود. حدّث الصفحة، وإذا استمر ذلك أبلغ عنه.')} /> : null}
      {s.blockers?.length ? (
        <Alert
          variant="warning"
          title={t('Resolve these before issuing:', 'عالج ما يلي قبل الإصدار:')}
          description={s.blockers.map((b) => (b === 'missing_shipping_fee' ? L('missingShippingFee') : L('changedSinceDraft'))).join(' · ')}
        />
      ) : null}
      {s.status === 'settled' ? (
        <Alert variant="success" title={`${L('reference')}: ${s.reference ?? '—'}`} description={s.negativeHandling ? (s.negativeHandling === 'collected' ? L('collected') : L('carryForward')) : undefined} />
      ) : null}
      {s.status === 'cancelled' && s.cancelReason ? <Alert variant="info" title={`${L('reason')}: ${s.cancelReason}`} /> : null}

      {s.needsAttention?.length ? (
        <Card padding="md">
          <p className="mb-2 font-semibold">{L('needsAttention')} ({s.needsAttention.length})</p>
          <ul className="space-y-1 text-sm">
            {s.needsAttention.map((a) => (
              <li key={`${a.orderId}-${a.reason}`}>
                <Link className="font-mono" to={`/orders/oms/${a.orderId}`}>{a.orderNumber ?? a.orderId}</Link> — {attentionReasonText(a.reason, isArabic)}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <DataTable
        title={`${t('Orders', 'الطلبات')} (${oms.length})`}
        columns={omsColumns}
        rows={oms}
        rowKey={(l) => l.id}
        getRowClassName={(l) => TONE_CLASS[settlementRowTone({ imdadFeeUsd: l.shippingFee, carrierCostUsd: l.carrierCostUsd ?? null, flags: l.flags })]}
        empty={t('No orders in this settlement.', 'لا توجد طلبات في هذه التسوية.')}
      />
      <DataTable
        title={`${t('Fees and other lines', 'الرسوم والبنود الأخرى')} (${other.length})`}
        columns={otherColumns}
        rows={other}
        rowKey={(l) => l.id}
        empty={t('No other lines.', 'لا توجد بنود أخرى.')}
      />
      <DataTable
        title={`${L('corrections')} (${corrections.length})`}
        columns={correctionColumns}
        rows={corrections}
        rowKey={(l) => l.id}
        empty={t('No corrections.', 'لا توجد تصحيحات.')}
      />

      <Card padding="md">
        <p className="mb-2 font-semibold">{t('History', 'السجل')}</p>
        <ul className="space-y-1 text-sm">
          {(history.data ?? []).map((e) => (
            <li key={e.id}>
              <span className="text-text-muted">{new Date(e.at).toLocaleString(isArabic ? 'ar' : 'en-GB')}</span> — {e.action.replace(/_/g, ' ')}
              {e.reason ? ` — ${e.reason}` : ''}
            </li>
          ))}
        </ul>
      </Card>

      <Modal
        open={!!d}
        onClose={() => !run.isPending && setDialog(null)}
        title={d?.title ?? ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)} disabled={run.isPending}>
              {t('Close', 'إغلاق')}
            </Button>
            <Button variant={d?.danger ? 'danger' : 'brand'} loading={run.isPending} onClick={() => d?.confirm()}>
              {t('Confirm', 'تأكيد')}
            </Button>
          </>
        }
      >
        {d?.body}
      </Modal>
    </AdminListPageShell>
  );
}
