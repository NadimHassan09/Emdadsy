import { useLegacyMoney } from '../../components/finance/LegacyFinance';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { Alert, Card, ListPageHeader, Skeleton } from '@ds';
import { Icon } from '@ds5';
import { BillingApi } from '../../api/billing';
import { VolumeAllocationPanel } from '../../components/billing/VolumeAllocationPanel';
import { describeRule, priceHiddenText } from '../../lib/billing-plan-form';
import { Button } from '../../components/Button';
import { DataTable, type Column } from '../../components/DataTable';
import { StatusBadge } from '../../components/StatusBadge';
import { useToast } from '../../components/ToastProvider';
import { QK } from '../../constants/query-keys';
import { useAuth } from '../../auth/AuthContext';
import {
  humanizeInvoiceStatus,
  invoiceStatusClass,
} from '../../lib/billing-invoice-display';
import {
  daysRemainingFromEnd,
  formatDate,
  formatDecimal,
} from '../../lib/billing-plan-overview';
import { tr } from '../../lib/ui-text';

const CURRENCY = 'USD';

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">{label}</dt>
      <dd className="mt-1 text-sm text-text-strong">{value}</dd>
    </div>
  );
}

function pendingSummary(pending: Record<string, unknown> | null | undefined): string[] {
  if (!pending || typeof pending !== 'object') return [];
  const lines: string[] = [];
  if (pending.reservedVolume != null) {
    lines.push(tr(`Reserved volume → ${formatDecimal(String(pending.reservedVolume), 2)} m³`, `الحجم المحجوز ← ${formatDecimal(String(pending.reservedVolume), 2)} م³`));
  }
  if (pending.fixedSubscriptionFee != null) {
    lines.push(tr(`Price → ${formatDecimal(String(pending.fixedSubscriptionFee))} ${CURRENCY}`, `السعر ← ${formatDecimal(String(pending.fixedSubscriptionFee))} ${CURRENCY}`));
  }
  if (pending.cycleLengthDays != null) {
    lines.push(tr(`Billing cycle → ${pending.cycleLengthDays} days`, `دورة الفوترة ← ${pending.cycleLengthDays} يوم`));
  }
  if (pending.planType != null) {
    lines.push(tr(`Plan type → ${String(pending.planType)}`, `نوع الخطة ← ${String(pending.planType)}`));
  }
  return lines;
}

export function BillingPlanDetailPage() {
  const legacyMoney = useLegacyMoney();
  const { clientId = '' } = useParams<{ clientId: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const canMutate = user?.role === 'super_admin' || user?.role === 'wh_manager';

  const detailQuery = useQuery({
    queryKey: QK.billing.planDetail(clientId),
    queryFn: () => BillingApi.getPlanDetailByClient(clientId),
    enabled: !!clientId,
  });

  const capacityQuery = useQuery({
    queryKey: QK.billing.capacity,
    queryFn: () => BillingApi.getCapacitySummary(),
    enabled: canMutate,
  });

  const storageQuery = useQuery({
    queryKey: [...QK.billing.capacity, 'company', clientId],
    queryFn: () => BillingApi.getCompanyStorage(clientId),
    enabled: canMutate && !!clientId,
  });

  const company = detailQuery.data?.company;
  const plan = detailQuery.data?.plan ?? null;
  const currentCycle = detailQuery.data?.currentCycle ?? null;
  const cycles = detailQuery.data?.cycles ?? [];
  const invoices = detailQuery.data?.invoices ?? [];
  const daysLeft = currentCycle ? daysRemainingFromEnd(currentCycle.endsAt) : null;
  const pendingLines = pendingSummary(plan?.pendingChanges as Record<string, unknown> | null);
  const isRestricted = company?.status === 'restricted';
  const canRenew =
    !!plan &&
    (isRestricted ||
      currentCycle?.status === 'active' ||
      !currentCycle ||
      currentCycle.status === 'expired');

  const renewMut = useMutation({
    mutationFn: () => BillingApi.renewPlan(plan!.id),
    onSuccess: (result) => {
      toast.success(
        result.mode === 'reactivated'
          ? tr('Billing plan renewed. Access restored and a new cycle started.', 'تم تجديد الخطة. أُعيد الوصول وبدأت دورة جديدة.')
          : tr('Billing cycle marked for renewal when it expires.', 'وُضعت دورة الفوترة للتجديد عند انتهائها.'),
      );
      void qc.invalidateQueries({ queryKey: QK.billing.planDetail(clientId) });
      void qc.invalidateQueries({ queryKey: QK.billing.plans });
      void qc.invalidateQueries({ queryKey: QK.billing.cycles });
      void qc.invalidateQueries({ queryKey: QK.billing.suspendedAccounts });
      void qc.invalidateQueries({ queryKey: QK.billing.overdueClients });
      void qc.invalidateQueries({ queryKey: QK.companies });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const cycleColumns: Column<(typeof cycles)[number]>[] = [
    { header: tr('Start', 'البداية'), accessor: (r) => formatDate(r.startsAt) },
    { header: tr('End', 'النهاية'), accessor: (r) => formatDate(r.endsAt) },
    { header: tr('Status', 'الحالة'), accessor: (r) => <StatusBadge status={r.status} /> },
  ];

  const invoiceColumns: Column<(typeof invoices)[number]>[] = [
    {
      header: tr('Invoice #', 'رقم الفاتورة'),
      accessor: (r) => (
        <span className="font-mono text-sm font-semibold text-brand-700">{r.invoiceNumber}</span>
      ),
    },
    {
      header: tr('Amount', 'المبلغ'),
      accessor: (r) => `${formatDecimal(r.grandTotal ?? r.totalAmount)} ${CURRENCY}`,
    },
    {
      header: tr('Issued', 'تاريخ الإصدار'),
      accessor: (r) => formatDate(r.issuedAt ?? r.createdAt),
    },
    {
      header: tr('Status', 'الحالة'),
      accessor: (r) => (
        <span className={`w-fit ${invoiceStatusClass(r.status)}`}>
          {humanizeInvoiceStatus(r.status)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5 animate-enter">
      <Link to="/billing/plans" className="ed-back">
        <Icon name="chevron-left" />
        {tr('Back to billing plans', 'العودة إلى خطط الفوترة')}
      </Link>

      <ListPageHeader
        icon="fa-file-invoice-dollar"
        title={company ? tr(`${company.name} — billing plan`, `${company.name} — خطة الفوترة`) : tr('Client billing plan', 'خطة فوترة العميل')}
        subtitle={tr('Subscription storage plan, current cycle, history, and invoices.', 'خطة اشتراك التخزين والدورة الحالية والسجل والفواتير.')}
        actions={
          canMutate ? (
            <div className="flex flex-wrap gap-2">
              {!plan ? (
                <Button variant="brand" onClick={() => navigate(`/billing/plans/${clientId}/edit`)}>
                  {tr('Create plan', 'إنشاء خطة')}
                </Button>
              ) : (
                <>
                  {canRenew ? (
                    <Button
                      variant="brand"
                      disabled={renewMut.isPending}
                      onClick={() => {
                        if (
                          !window.confirm(
                            isRestricted || !currentCycle || currentCycle.status === 'expired'
                              ? tr('Renew this billing plan? This restores access and starts a new billing cycle.', 'تجديد خطة الفوترة؟ سيُعاد الوصول وتبدأ دورة فوترة جديدة.')
                              : tr('Mark this billing cycle for renewal when it expires?', 'وضع دورة الفوترة هذه للتجديد عند انتهائها؟'),
                          )
                        ) {
                          return;
                        }
                        renewMut.mutate();
                      }}
                    >
                      {tr('Renew', 'تجديد')}
                    </Button>
                  ) : null}
                  <Button variant="secondary" onClick={() => navigate(`/billing/plans/${clientId}/edit`)}>
                    {tr('Edit plan', 'تعديل الخطة')}
                  </Button>
                </>
              )}
            </div>
          ) : undefined
        }
      />

      {detailQuery.isPending ? (
        <Card className="p-5 sm:p-6">
          <div className="space-y-4" aria-busy="true">
            <Skeleton height={28} width="40%" />
            <Skeleton height={180} />
          </div>
        </Card>
      ) : null}
      {detailQuery.isError ? (
        <Alert variant="error" title={tr('Could not load client billing details.', 'تعذر تحميل تفاصيل فوترة العميل.')} />
      ) : null}

      {!plan && !detailQuery.isPending ? (
        <div className="rounded-xl border border-dashed border-border-strong bg-surface-sunken p-6 text-center">
          <p className="text-sm text-text-body">{tr('This client has no billing plan yet.', 'لا توجد خطة فوترة لهذا العميل بعد.')}</p>
          {canMutate ? (
            <Button className="mt-3" variant="brand" onClick={() => navigate(`/billing/plans/${clientId}/edit`)}>
              {tr('Create billing plan', 'إنشاء خطة فوترة')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {plan ? (
        <>
          {pendingLines.length > 0 ? (
            <div className="rounded-xl border border-status-warning-border bg-status-warning-bg px-4 py-3 text-sm text-status-warning-fg">
              <p className="font-semibold">{tr('Pending changes (apply on next billing cycle)', 'تغييرات معلّقة (تُطبَّق في دورة الفوترة التالية)')}</p>
              <ul className="mt-1 list-disc pl-5">
                {pendingLines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <VolumeAllocationPanel
            capacity={capacityQuery.data}
            storage={storageQuery.data}
            reservedVolume={plan.reservedVolume}
            loading={storageQuery.isLoading || capacityQuery.isLoading}
            title={tr('Client storage', 'تخزين العميل')}
            description={tr('Used storage = current inventory quantity × product volume (CBM).', 'التخزين المستخدم = كمية المخزون الحالية × حجم المنتج (م³).')}
          />

          <section className="rounded-xl border border-border bg-surface-card p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-text-strong">{tr('Current plan', 'الخطة الحالية')}</h3>
              <StatusBadge status={plan.active ? 'active' : 'paused'} />
              {company?.status === 'restricted' ? (
                <span className="badge badge-cancelled w-fit">{tr('restricted', 'مقيّد')}</span>
              ) : null}
            </div>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <DetailField label={tr('Client', 'العميل')} value={company?.name ?? '—'} />
              {/* FIN-0129: the Milestone 8 plan (subscription, order fees per type, COD fee). */}
              <DetailField
                label={tr('Subscription per cycle', 'الاشتراك لكل دورة')}
                value={plan.fixedSubscriptionFee === null ? priceHiddenText() : `${formatDecimal(plan.fixedSubscriptionFee)} ${CURRENCY}`}
              />
              <DetailField label={tr('COD fee', 'رسوم التحصيل')} value={tr(`${formatDecimal(plan.codFeePercent ?? '0', 2)}% of collected COD`, `${formatDecimal(plan.codFeePercent ?? '0', 2)}% من المبلغ المحصّل`)} />
              <DetailField label={tr('Inbound order fee', 'رسوم طلب الوارد')} value={plan.hasRules === false ? tr('Not set yet', 'غير محددة بعد') : describeRule(plan.rules?.inbound)} />
              <DetailField label={tr('Outbound order fee', 'رسوم طلب الصادر')} value={plan.hasRules === false ? tr('Not set yet', 'غير محددة بعد') : describeRule(plan.rules?.outbound)} />
              <DetailField label={tr('OMS order fee', 'رسوم طلب OMS')} value={plan.hasRules === false ? tr('Not set yet', 'غير محددة بعد') : describeRule(plan.rules?.oms)} />
              <DetailField label={tr('Billing cycle', 'دورة الفوترة')} value={tr(`${plan.cycleLengthDays} days`, `${plan.cycleLengthDays} يوم`)} />
              <DetailField
                label={tr('Auto-renewal', 'التجديد التلقائي')}
                value={plan.autoRenew === false ? tr('Off', 'متوقف') : tr('On', 'مفعّل')}
              />
              <DetailField label={tr('Created date', 'تاريخ الإنشاء')} value={formatDate(plan.createdAt)} />
            </dl>
          </section>

          <section className="rounded-xl border border-border bg-surface-card p-4 shadow-sm">
            <h3 className="text-sm font-semibold text-text-strong">{tr('Current billing cycle', 'دورة الفوترة الحالية')}</h3>
            {currentCycle ? (
              <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <DetailField label={tr('Start', 'البداية')} value={formatDate(currentCycle.startsAt)} />
                <DetailField label={tr('End', 'النهاية')} value={formatDate(currentCycle.endsAt)} />
                <DetailField label={tr('Next renewal', 'التجديد القادم')} value={formatDate(currentCycle.endsAt)} />
                <DetailField
                  label={tr('Days remaining', 'الأيام المتبقية')}
                  value={
                    daysLeft != null && daysLeft > 0
                      ? tr(`${daysLeft} days`, `${daysLeft} يوم`)
                      : daysLeft === 0
                        ? tr('Last day', 'اليوم الأخير')
                        : tr('Expired', 'منتهية')
                  }
                />
                <DetailField label={tr('Cycle status', 'حالة الدورة')} value={tr(currentCycle.status, ({ active: 'نشطة', expired: 'منتهية', renewed: 'مجددة', closed: 'مغلقة', pending: 'معلّقة' } as Record<string, string>)[currentCycle.status] ?? currentCycle.status)} />
              </dl>
            ) : (
              <p className="mt-2 text-sm text-text-muted">{tr('No active billing cycle for this client.', 'لا توجد دورة فوترة نشطة لهذا العميل.')}</p>
            )}
          </section>

          <DataTable
            title={tr('Cycle history', 'سجل الدورات')}
            description={tr('Recent billing cycles for this client.', 'أحدث دورات الفوترة لهذا العميل.')}
            columns={cycleColumns}
            rows={cycles}
            rowKey={(r) => r.id}
            empty={tr('No billing cycles yet.', 'لا توجد دورات فوترة بعد.')}
          />

          {legacyMoney.visible ? (
            <DataTable
              title={tr('Recent invoices', 'أحدث الفواتير')}
              description={tr('Subscription invoices for this client.', 'فواتير الاشتراك لهذا العميل.')}
              columns={invoiceColumns}
              rows={invoices}
              rowKey={(r) => r.id}
              onRowClick={(r) => navigate(`/billing/invoices/${r.id}`)}
              empty={tr('No invoices yet.', 'لا توجد فواتير بعد.')}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
