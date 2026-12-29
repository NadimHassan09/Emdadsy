import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { Alert, AdvancedFilterSection, countNonEmptyFilters } from '@ds';
import { BillingApi, type BillingPlanOverviewItem } from '../../api/billing';
import { AdminListPageShell } from '../../components/AdminListPageShell';
import { AnchoredDropdown } from '../../components/AnchoredDropdown';
import { Button } from '../../components/Button';
import { DataTable, type Column } from '../../components/DataTable';
import { useToast } from '../../components/ToastProvider';
import { QK } from '../../constants/query-keys';
import { useAuth } from '../../auth/AuthContext';
import { useFilters } from '../../hooks/useFilters';
import {
  CHUNK_SIZE_STANDARD,
  useChunkedServerPagination,
} from '../../hooks/useChunkedServerPagination';
import { useCachedState } from '../../hooks/useCachedState';
import {
  FILTER_COMPACT_SEARCH_CLASS,
  FILTER_COMPACT_SELECT_CLASS,
  FILTER_FIELD_CONTROL_CLASS,
  FILTER_FIELD_LABEL_CLASS,
  FILTER_FIELD_LABEL_GAP_CLASS,
} from '../../components/filter-panel-styles';
import { adminMediaSrc } from '../../lib/admin-media';
import { describeRule, priceHiddenText } from '../../lib/billing-plan-form';
import {
  formatDate,
  formatDecimal,
} from '../../lib/billing-plan-overview';
import { tr } from '../../lib/ui-text';

type ListFilters = {
  search: string;
  planStatus: '' | 'active' | 'inactive';
  cycleStartFrom: string;
  cycleStartTo: string;
  cycleEndFrom: string;
  cycleEndTo: string;
};

const INITIAL_FILTERS: ListFilters = {
  search: '',
  planStatus: '',
  cycleStartFrom: '',
  cycleStartTo: '',
  cycleEndFrom: '',
  cycleEndTo: '',
};

const CURRENCY = 'USD';

const PLAN_HEADER_AR: Record<string, string> = {
  Subscription: 'الاشتراك',
  'OMS order fee': 'رسوم طلب OMS',
  'COD fee': 'رسوم التحصيل',
};

function BillingLabel({
  text,
  variant,
}: {
  text: string;
  variant: 'success' | 'warning' | 'danger' | 'neutral';
}) {
  const cls = {
    success: 'badge-complete',
    warning: 'badge-progress',
    danger: 'badge-cancelled',
    neutral: 'badge-draft',
  }[variant];
  return <span className={`badge w-fit ${cls}`}>{text}</span>;
}

export function BillingPlansPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const canMutate = user?.role === 'super_admin' || user?.role === 'wh_manager';

  const { draftFilters, appliedFilters, setDraft, applyFilters, resetFilters } =
    useFilters<ListFilters>(INITIAL_FILTERS);
  const [advancedOpen, setAdvancedOpen] = useCachedState(
    'billing-plans:advanced-filters-open',
    false,
  );

  const [openActionId, setOpenActionId] = useState<string | null>(null);

  const suspendMut = useMutation({
    mutationFn: (planId: string) => BillingApi.suspendPlan(planId),
    onSuccess: () => {
      toast.success(tr('Billing plan suspended. Subscription is frozen.', 'تم تعليق خطة الفوترة. الاشتراك مجمّد.'));
      void qc.invalidateQueries({ queryKey: QK.billing.plans });
      void qc.invalidateQueries({ queryKey: QK.billing.capacity });
      void qc.invalidateQueries({ queryKey: QK.companies });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const resumeMut = useMutation({
    mutationFn: (planId: string) => BillingApi.resumePlan(planId),
    onSuccess: () => {
      toast.success(tr('Billing plan resumed. Subscription is active again.', 'تم استئناف خطة الفوترة. الاشتراك نشط من جديد.'));
      void qc.invalidateQueries({ queryKey: QK.billing.plans });
      void qc.invalidateQueries({ queryKey: QK.billing.capacity });
      void qc.invalidateQueries({ queryKey: QK.companies });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const renewMut = useMutation({
    mutationFn: (planId: string) => BillingApi.renewPlan(planId),
    onSuccess: (result) => {
      toast.success(
        result.mode === 'reactivated'
          ? tr('Billing plan renewed. Access restored and a new cycle started.', 'تم تجديد الخطة. أُعيد الوصول وبدأت دورة جديدة.')
          : tr('Billing cycle marked for renewal when it expires.', 'وُضعت دورة الفوترة للتجديد عند انتهائها.'),
      );
      void qc.invalidateQueries({ queryKey: QK.billing.plans });
      void qc.invalidateQueries({ queryKey: QK.billing.cycles });
      void qc.invalidateQueries({ queryKey: QK.billing.capacity });
      void qc.invalidateQueries({ queryKey: QK.billing.suspendedAccounts });
      void qc.invalidateQueries({ queryKey: QK.billing.overdueClients });
      void qc.invalidateQueries({ queryKey: QK.companies });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  useEffect(() => {
    if (!openActionId) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Element | null;
      if (!target) return;
      // Menu is portaled to document.body — must include menu root, not only the trigger.
      if (
        target.closest('[data-billing-action-trigger="true"]') ||
        target.closest('[data-billing-action-menu="true"]') ||
        target.closest('[data-billing-action-menu-button="true"]')
      ) {
        return;
      }
      setOpenActionId(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [openActionId]);

  const serverFilters = useMemo(
    () => ({
      search: appliedFilters.search.trim() || undefined,
      planStatus: appliedFilters.planStatus || undefined,
      cycleStartFrom: appliedFilters.cycleStartFrom || undefined,
      cycleStartTo: appliedFilters.cycleStartTo || undefined,
      expiryFrom: appliedFilters.cycleEndFrom || undefined,
      expiryTo: appliedFilters.cycleEndTo || undefined,
      sort_by: 'createdAt' as const,
      sort_dir: 'desc' as const,
    }),
    [appliedFilters],
  );

  const pagination = useChunkedServerPagination<BillingPlanOverviewItem>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: serverFilters,
    fetchChunk: (offset, limit) =>
      BillingApi.listPlansPage({ ...serverFilters, offset, limit }),
    rtQueryKeyPrefix: QK.billing.plans,
    chunkQueryKeyPrefix: 'billing-plans-chunk',
  });

  const columns: Column<BillingPlanOverviewItem>[] = [
    {
      header: tr('Client', 'العميل'),
      accessor: (r) => {
        const logoSrc = adminMediaSrc(r.companyLogoUrl);
        return (
          <div className="flex items-center gap-3">
            {logoSrc ? (
              <img
                src={logoSrc}
                alt=""
                className="h-9 w-9 shrink-0 rounded-lg border border-border object-cover"
              />
            ) : (
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-sunken text-text-faint">
                <i className="fa-solid fa-building text-xs" aria-hidden="true" />
              </div>
            )}
            <span className="min-w-0 truncate font-medium text-text-strong">{r.companyName}</span>
          </div>
        );
      },
    },
    {
      header: tr('Remaining days', 'الأيام المتبقية'),
      accessor: (r) => {
        if (r.daysRemaining == null) {
          return <span className="text-sm text-text-muted">—</span>;
        }
        if (r.daysRemaining < 0) {
          return <BillingLabel text={tr('Expired', 'منتهية')} variant="danger" />;
        }
        if (r.daysRemaining === 0) {
          return <BillingLabel text={tr('Last day', 'اليوم الأخير')} variant="warning" />;
        }
        const text = tr(`${r.daysRemaining} day${r.daysRemaining === 1 ? '' : 's'}`, `${r.daysRemaining} يوم`);
        if (r.daysRemaining <= 3) {
          return <BillingLabel text={text} variant="danger" />;
        }
        if (r.daysRemaining <= 7) {
          return <BillingLabel text={text} variant="warning" />;
        }
        return <span className="text-sm text-text-body">{text}</span>;
      },
    },
    // FIN-0129: plan summary in the Milestone 8 model (no volume charge, D-022).
    {
      header: 'Subscription',
      accessor: (r) => (r.plan.fixedSubscriptionFee === null ? priceHiddenText() : `${formatDecimal(r.plan.fixedSubscriptionFee)} ${CURRENCY}`),
    },
    {
      header: 'OMS order fee',
      accessor: (r) =>
        r.plan.hasRules === false ? (
          <BillingLabel text={tr('Rules not set', 'القواعد غير محددة')} variant="warning" />
        ) : (
          <span className="text-xs text-text-body">{describeRule(r.plan.rules?.oms)}</span>
        ),
    },
    {
      header: 'COD fee',
      accessor: (r) => `${formatDecimal(r.plan.codFeePercent ?? '0', 2)}%`,
    },
    {
      header: tr('Billing cycle', 'دورة الفوترة'),
      accessor: (r) => tr(`${r.plan.cycleLengthDays} days`, `${r.plan.cycleLengthDays} يوم`),
    },
    {
      header: tr('Current cycle', 'الدورة الحالية'),
      accessor: (r) => {
        const start = formatDate(r.cycleStart);
        const end = formatDate(r.cycleEnd);
        if (start === '—' && end === '—') {
          return <span className="text-sm text-text-muted">—</span>;
        }
        return (
          <span className="text-sm text-text-body">
            {start}
            <span className="mx-1 text-text-muted">→</span>
            {end}
          </span>
        );
      },
    },
    {
      header: tr('Status', 'الحالة'),
      accessor: (r) =>
        r.plan.active ? (
          <BillingLabel text={tr('Active', 'نشطة')} variant="success" />
        ) : (
          <BillingLabel text={tr('Inactive', 'غير نشطة')} variant="neutral" />
        ),
    },
    {
      header: tr('Auto renewal', 'التجديد التلقائي'),
      accessor: (r) =>
        r.plan.autoRenew === false ? (
          <BillingLabel text={tr('Off', 'متوقف')} variant="neutral" />
        ) : (
          <BillingLabel text={tr('On', 'مفعّل')} variant="success" />
        ),
    },
    {
      header: tr('Actions', 'الإجراءات'),
      accessor: (r) => (
        <div className="relative" data-billing-action-trigger="true" onClick={(e) => e.stopPropagation()}>
          <AnchoredDropdown
            open={openActionId === r.plan.id}
            align="end"
            menuRootProps={{ 'data-billing-action-menu': 'true' }}
            trigger={
              <button
                type="button"
                className="ed-iconbtn ed-iconbtn-sm"
                data-billing-action-menu-button="true"
                onClick={() => setOpenActionId((cur) => (cur === r.plan.id ? null : r.plan.id))}
                aria-label={tr('Open actions', 'فتح الإجراءات')}
                aria-expanded={openActionId === r.plan.id}
                aria-haspopup="menu"
              >
                <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden>
                  <path d="M4 10a1.5 1.5 0 1 1 3 0 1.5 1.5 0 0 1-3 0Zm4.5 0a1.5 1.5 0 1 1 3.001 0A1.5 1.5 0 0 1 8.5 10ZM13 10a1.5 1.5 0 1 1 3.001 0A1.5 1.5 0 0 1 13 10Z" />
                </svg>
              </button>
            }
          >
            <button
              type="button"
              className="ed-menu-item"
              onClick={() => {
                setOpenActionId(null);
                navigate(`/billing/plans/${r.companyId}`);
              }}
            >
              {tr('View', 'عرض')}
            </button>
            {canMutate ? (
              <button
                type="button"
                className="ed-menu-item"
                onClick={() => {
                  setOpenActionId(null);
                  navigate(`/billing/plans/${r.companyId}/edit`);
                }}
              >
                {tr('Edit', 'تعديل')}
              </button>
            ) : null}
            {canMutate &&
            (r.billingStatus === 'restricted' ||
              r.cycleStatus === 'active' ||
              r.cycleStatus === 'expired' ||
              r.cycleStatus === 'none') ? (
              <button
                type="button"
                className="block w-full px-3 py-2 text-left text-sm text-status-success-fg hover:bg-status-success-bg"
                disabled={renewMut.isPending}
                onClick={() => {
                  const restricted = r.billingStatus === 'restricted' || r.cycleStatus !== 'active';
                  if (
                    !window.confirm(
                      restricted
                        ? tr(`Renew billing plan for ${r.companyName}? This restores access and starts a new billing cycle.`, `تجديد خطة الفوترة لـ ${r.companyName}؟ سيُعاد الوصول وتبدأ دورة فوترة جديدة.`)
                        : tr(`Mark billing cycle for ${r.companyName} for renewal when it expires?`, `وضع دورة فوترة ${r.companyName} للتجديد عند انتهائها؟`),
                    )
                  ) {
                    return;
                  }
                  setOpenActionId(null);
                  renewMut.mutate(r.plan.id);
                }}
              >
                {tr('Renew', 'تجديد')}
              </button>
            ) : null}
            {canMutate && r.plan.active ? (
              <button
                type="button"
                className="ed-menu-item ed-danger"
                disabled={suspendMut.isPending}
                onClick={() => {
                  if (
                    !window.confirm(
                      tr(`Suspend billing plan for ${r.companyName}? This freezes the subscription and stops auto-renewal.`, `تعليق خطة فوترة ${r.companyName}؟ سيُجمَّد الاشتراك ويتوقف التجديد التلقائي.`),
                    )
                  ) {
                    return;
                  }
                  setOpenActionId(null);
                  suspendMut.mutate(r.plan.id);
                }}
              >
                {tr('Suspend', 'تعليق')}
              </button>
            ) : null}
            {canMutate && !r.plan.active ? (
              <button
                type="button"
                className="block w-full px-3 py-2 text-left text-sm text-status-success-fg hover:bg-status-success-bg"
                disabled={resumeMut.isPending}
                onClick={() => {
                  if (
                    !window.confirm(
                      tr(`Resume billing plan for ${r.companyName}? This reactivates the subscription and starts a new billing cycle if needed.`, `استئناف خطة فوترة ${r.companyName}؟ سيُعاد تفعيل الاشتراك وتبدأ دورة جديدة عند الحاجة.`),
                    )
                  ) {
                    return;
                  }
                  setOpenActionId(null);
                  resumeMut.mutate(r.plan.id);
                }}
              >
                {tr('Resume', 'استئناف')}
              </button>
            ) : null}
          </AnchoredDropdown>
        </div>
      ),
    },
  ];

  return (
    <AdminListPageShell
      icon="fa-file-invoice-dollar"
      title={tr('Billing plans', 'خطط الفوترة')}
      subtitle={tr("Every client's plan: subscription per cycle, order fees per type and COD fee.", 'خطة كل عميل: الاشتراك لكل دورة ورسوم الطلبات حسب النوع ورسوم التحصيل.')}
      actions={
        canMutate ? (
          // FIN-0065: templates and the separate "New plan" page are retired; a plan is created
          // with its company (Clients > New company) and edited from here.
          <div className="flex flex-wrap gap-2">
            <Button variant="brand" onClick={() => navigate('/clients?create=1')}>
              {tr('+ New company with plan', '+ شركة جديدة مع خطة')}
            </Button>
          </div>
        ) : undefined
      }
    >
      <AdvancedFilterSection
        advancedOpen={advancedOpen}
        onAdvancedOpenChange={setAdvancedOpen}
        loading={pagination.isFetching}
        activeCount={countNonEmptyFilters(appliedFilters, [
          'planStatus',
          'cycleStartFrom',
          'cycleStartTo',
          'cycleEndFrom',
          'cycleEndTo',
        ])}
        onApply={applyFilters}
        onReset={() => {
          resetFilters();
          setAdvancedOpen(false);
        }}
        compact={
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative min-w-0 flex-1 sm:max-w-sm">
              <i
                className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-text-faint"
                aria-hidden
              />
              <input
                value={draftFilters.search}
                onChange={(e) => setDraft({ search: e.target.value })}
                placeholder={tr('Search client…', 'ابحث عن عميل…')}
                className={FILTER_COMPACT_SEARCH_CLASS}
              />
            </div>
            <select
              value={draftFilters.planStatus}
              onChange={(e) =>
                setDraft({ planStatus: e.target.value as ListFilters['planStatus'] })
              }
              aria-label={tr('Status', 'الحالة')}
              className={FILTER_COMPACT_SELECT_CLASS}
            >
              <option value="">{tr('All statuses', 'كل الحالات')}</option>
              <option value="active">{tr('Active', 'نشطة')}</option>
              <option value="inactive">{tr('Inactive', 'غير نشطة')}</option>
            </select>
          </div>
        }
      >
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {tr('Client', 'العميل')}
          </label>
          <input
            value={draftFilters.search}
            onChange={(e) => setDraft({ search: e.target.value })}
            placeholder={tr('Search client…', 'ابحث عن عميل…')}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {tr('Status', 'الحالة')}
          </label>
          <select
            value={draftFilters.planStatus}
            onChange={(e) =>
              setDraft({ planStatus: e.target.value as ListFilters['planStatus'] })
            }
            className={FILTER_FIELD_CONTROL_CLASS}
          >
            <option value="">{tr('All statuses', 'كل الحالات')}</option>
            <option value="active">{tr('Active', 'نشطة')}</option>
            <option value="inactive">{tr('Inactive', 'غير نشطة')}</option>
          </select>
        </div>
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {tr('Cycle start from', 'بداية الدورة من')}
          </label>
          <input
            type="date"
            value={draftFilters.cycleStartFrom}
            onChange={(e) => setDraft({ cycleStartFrom: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {tr('Cycle start to', 'بداية الدورة إلى')}
          </label>
          <input
            type="date"
            value={draftFilters.cycleStartTo}
            onChange={(e) => setDraft({ cycleStartTo: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {tr('Cycle end from', 'نهاية الدورة من')}
          </label>
          <input
            type="date"
            value={draftFilters.cycleEndFrom}
            onChange={(e) => setDraft({ cycleEndFrom: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label className={`${FILTER_FIELD_LABEL_CLASS} ${FILTER_FIELD_LABEL_GAP_CLASS}`}>
            {tr('Cycle end to', 'نهاية الدورة إلى')}
          </label>
          <input
            type="date"
            value={draftFilters.cycleEndTo}
            onChange={(e) => setDraft({ cycleEndTo: e.target.value })}
            className={FILTER_FIELD_CONTROL_CLASS}
          />
        </div>
      </AdvancedFilterSection>

      <DataTable
        columns={columns.map((c) => (typeof c.header === 'string' && PLAN_HEADER_AR[c.header] ? { ...c, header: tr(c.header, PLAN_HEADER_AR[c.header]) } : c))}
        rows={pagination.rows}
        rowKey={(r) => r.plan.id}
        onRowClick={(r) => navigate(`/billing/plans/${r.companyId}`)}
        getRowClassName={(r) =>
          r.daysRemaining != null && r.daysRemaining >= 0 && r.daysRemaining <= 3
            ? 'bg-red-50/80 dark:bg-red-950/25'
            : undefined
        }
        loading={pagination.isInitialLoading}
        empty={tr('No billing plans match your filters.', 'لا توجد خطط فوترة تطابق المرشحات.')}
        serverPagination={pagination.serverPagination}
      />

      {pagination.isError ? (
        <Alert variant="error" title={(pagination.error as Error).message} className="mb-4" />
      ) : null}
    </AdminListPageShell>
  );
}
