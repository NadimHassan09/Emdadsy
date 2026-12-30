import { useMemo, type ReactNode } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, EmptyState, Icon, Input, Page, PageHead, PillTabs, StatusCards, formatDate } from '@ds5';
import type { IconName, StatusCardItem, Tone } from '@ds5';

import { BusinessDashboardApi, type BusinessDashboard, type StatusCounts } from '../api/business-dashboard';
import { CompaniesApi } from '../api/companies';
import type { CurrencyFigure } from '../api/settlements';
import { useAuth } from '../auth/AuthContext';
import { CarrierPerformanceCard } from '../components/dashboard/CarrierPerformanceCard';
import { ShippingFeeCalculator } from '../components/dashboard/ShippingFeeCalculator';
import { useClaimSectionNav } from '../components/section-nav-ownership';
import { QK } from '../constants/query-keys';
import { rateText } from '../lib/exchange-rate';
import { figureLines } from '../lib/settlements';
import { PERIODS, periodRange, listLink, type DashboardPeriod } from '../lib/business-dashboard';
import { isOmsCodReturnsPath, isOmsCodReturnsUiEnabled } from '../lib/oms-cod-returns-ui';
import { canAccessPath, isFixedReadOnlyRole, isViewerRole } from '../lib/rbac';
import { isArabicUi, tr } from '../lib/ui-text';
import { ltrText, moneyText } from '../../../shared/lib/money-text';
import { ClientFilterSelect } from '../components/ClientFilterSelect';

type Labels = Record<string, [string, string]>;

const PERIOD_LABELS: Record<DashboardPeriod, [string, string]> = {
  today: ['Today', 'اليوم'],
  '7d': ['Last 7 days', 'آخر 7 أيام'],
  month: ['This month', 'هذا الشهر'],
  '30d': ['Last 30 days', 'آخر 30 يوماً'],
  all: ['All time', 'كل الوقت'],
  custom: ['Custom', 'مخصص'],
};

/** The status cards of the OMS orders list, in the same order (backend OMS_NAV_STATUS_KEYS). */
const OMS_STATUSES: Array<{ value: string; label: [string, string]; tone: Tone; icon: IconName }> = [
  { value: 'waiting_for_confirmation', label: ['Waiting confirmation', 'بانتظار التأكيد'], tone: 'warning', icon: 'hourglass' },
  { value: 'confirmed_waiting_for_admin_approval', label: ['Waiting approval', 'بانتظار الموافقة'], tone: 'fuchsia', icon: 'shield-check' },
  { value: 'processing', label: ['Processing', 'قيد المعالجة'], tone: 'blue', icon: 'package-open' },
  { value: 'ready_to_ship', label: ['Ready to ship', 'جاهز للشحن'], tone: 'info', icon: 'package-check' },
  { value: 'shipped', label: ['Out for delivery', 'قيد التوصيل'], tone: 'teal', icon: 'truck' },
  { value: 'delivered', label: ['Delivered', 'تم التسليم'], tone: 'success', icon: 'circle-check' },
  { value: 'return_pending_receipt', label: ['Return pending', 'بانتظار استلام المرتجع'], tone: 'violet', icon: 'clock' },
  { value: 'returned', label: ['Returned', 'مرتجع'], tone: 'orange', icon: 'undo' },
  { value: 'cancelled', label: ['Cancelled', 'ملغى'], tone: 'danger', icon: 'ban' },
];

const INBOUND_LABELS: Labels = {
  draft: ['Draft', 'مسودة'],
  pending_approval: ['Pending approval', 'بانتظار الموافقة'],
  confirmed: ['Confirmed', 'مؤكد'],
  in_progress: ['In progress', 'قيد التنفيذ'],
  partially_received: ['Partially received', 'مستلم جزئياً'],
  completed: ['Completed', 'مكتمل'],
  cancelled: ['Cancelled', 'ملغى'],
};
const OUTBOUND_LABELS: Labels = {
  draft: ['Draft', 'مسودة'],
  pending_approval: ['Pending approval', 'بانتظار الموافقة'],
  pending_stock: ['Pending stock', 'بانتظار المخزون'],
  confirmed: ['Confirmed', 'مؤكد'],
  allocated: ['Allocated', 'محجوز'],
  picking: ['Picking', 'قيد الالتقاط'],
  packing: ['Packing', 'قيد التغليف'],
  waiting_for_shipping_method: ['Waiting shipping method', 'بانتظار طريقة الشحن'],
  waiting_for_shipping_details: ['Waiting shipping details', 'بانتظار تفاصيل الشحن'],
  ready_to_ship: ['Ready to ship', 'جاهز للشحن'],
  out_for_delivery: ['Out for delivery', 'قيد التوصيل'],
  shipped: ['Shipped', 'تم الشحن'],
  externally_fulfilled: ['Fulfilled externally', 'منفذ خارجياً'],
  delivered: ['Delivered', 'تم التسليم'],
  returned: ['Returned', 'مرتجع'],
  cancelled: ['Cancelled', 'ملغى'],
};
const OMS_RETURN_LABELS: Labels = {
  requested: ['Requested', 'مطلوب'],
  approved: ['Approved', 'موافق عليه'],
  rejected: ['Rejected', 'مرفوض'],
  completed: ['Completed', 'مكتمل'],
  cancelled: ['Cancelled', 'ملغى'],
};
const WAREHOUSE_RETURN_LABELS: Labels = {
  draft: ['Draft', 'مسودة'],
  confirmed: ['Confirmed', 'مؤكد'],
  receiving: ['Receiving', 'قيد الاستلام'],
  inspecting: ['Inspecting', 'قيد الفحص'],
  completed: ['Completed', 'مكتمل'],
  cancelled: ['Cancelled', 'ملغى'],
};

const num = (v: number) => v.toLocaleString('en-US');
const usd = (v: string) => Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const rate = (v: number | null) => (v == null ? '—' : `${v}%`);

/** D-179: one line per currency. */
const figure = (f: CurrencyFigure) => figureLines(f, isArabicUi()).map(({ text, note }) => (
  <span key={text + note} style={{ display: 'block' }}>
    <bdi>{text}</bdi>
    {note ? <small style={{ display: 'block' }}>{note}</small> : null}
  </span>
));

type Open = (() => void) | undefined;

function Kpi({ title, value, hint, icon, tone, onClick, testId }: {
  title: string;
  value: ReactNode;
  hint?: ReactNode;
  icon: IconName;
  tone: Tone;
  onClick?: () => void;
  testId: string;
}) {
  return (
    <button type="button" className="ed-dash-kpi" data-tone={tone} data-testid={testId} onClick={onClick} disabled={!onClick}>
      <span className="ed-dash-kpi-top">
        {title}
        <span className="ed-dash-kpi-icon">
          <Icon name={icon} />
        </span>
      </span>
      <b className="ed-num">{value}</b>
      {hint ? <small>{hint}</small> : null}
    </button>
  );
}

function Card({ title, sub, children, testId }: { title: string; sub?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="ed-card" data-testid={testId}>
      <div className="ed-card-head">
        <div>
          <h2 className="ed-card-title">{title}</h2>
          {sub ? <p className="ed-card-sub">{sub}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

function StatusList({ title, counts, labels, open, testId }: {
  title: string;
  counts: StatusCounts;
  labels: Labels;
  /** Opens the list on one status ('' = all); undefined when the user cannot open the list. */
  open?: (status: string) => void;
  testId: string;
}) {
  const rows = [
    { status: '', label: tr('All', 'الكل'), count: counts.total },
    ...Object.keys({ ...labels, ...counts.byStatus })
      .filter((status) => counts.byStatus[status])
      .map((status) => ({
        status,
        label: labels[status] ? tr(...labels[status]) : status.replace(/_/g, ' '),
        count: counts.byStatus[status],
      })),
  ];
  return (
    <Card title={title} testId={testId}>
      <div className="ed-dash-rows">
        {rows.map((r) => (
          <button
            key={r.status || 'all'}
            type="button"
            className="ed-dash-row"
            data-testid={`${testId}-${r.status || 'all'}`}
            // A status the list page does not know cannot be used as its filter.
            disabled={!open || (!!r.status && !labels[r.status])}
            onClick={() => open?.(r.status)}
          >
            <span>{r.label}</span>
            <b className="ed-num">{num(r.count)}</b>
          </button>
        ))}
      </div>
    </Card>
  );
}

/** Owner 2026-12-08: the one admin dashboard, orders and money first. Every figure opens its list. */
export function BusinessDashboardPage() {
  useClaimSectionNav();
  const { user } = useAuth();
  const role = user?.role;
  const navigate = useNavigate();

  // Filters live in the URL, so Back from a list returns to the same view.
  const [params, setParams] = useSearchParams();
  const period = PERIODS.find((p) => p === params.get('period')) ?? 'month';
  const companyId = params.get('companyId') ?? '';
  const range = periodRange(period, new Date(), params.get('from') ?? '', params.get('to') ?? '');
  const setFilter = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  const query = useMemo(
    () => ({ from: range.from || undefined, to: range.to || undefined, companyId: companyId || undefined }),
    [range.from, range.to, companyId],
  );
  const dashboard = useQuery({ placeholderData: keepPreviousData,
    queryKey: ['dashboard', 'business', query],
    queryFn: () => BusinessDashboardApi.get(query),
  });
  const companies = useQuery({ placeholderData: keepPreviousData, queryKey: QK.companies, queryFn: () => CompaniesApi.list(), staleTime: 10 * 60_000 });

  const can = (path: string) =>
    canAccessPath(role, path) && (isOmsCodReturnsUiEnabled() || !isOmsCodReturnsPath(path));
  const go = (path: string, filters?: Record<string, string>): Open =>
    can(path) ? () => navigate(listLink(path, filters)) : undefined;
  /** A list filtered like the dashboard: same client and dates. */
  const dated = (status: string, client = companyId) => ({
    status,
    companyId: client,
    createdFrom: range.from,
    createdTo: range.to,
  });
  const openOms = (status: string, client = companyId) =>
    go('/orders/oms', { ...dated(status, client), dateMode: 'created' });
  const openList = (path: string) =>
    can(path) ? (status: string) => navigate(listLink(path, dated(status))) : undefined;

  const data = dashboard.data?.orders ? dashboard.data : undefined;
  // M1-06: a read-only role sees its own area only.
  const showOms = !isFixedReadOnlyRole(role) || can('/orders/oms');
  const showWms = !isFixedReadOnlyRole(role) || can('/orders/inbound');
  const canCreate = !isFixedReadOnlyRole(role) && !isViewerRole(role);
  const canSettle = role === 'super_admin' || role === 'wh_manager' || role === 'finance';
  const settlementsOn = data?.money?.settlementsEnabled === true;
  const hasMoney = !!data?.money;

  const actions: Array<{ key: string; label: string; icon: IconName; tone: Tone; path: string; show: boolean; filters?: Record<string, string> }> = [
    { key: 'oms', label: tr('New OMS order', 'طلب OMS جديد'), icon: 'plus', tone: 'success', path: '/orders/oms/new', show: canCreate },
    { key: 'settlement', label: tr('New settlement', 'تسوية جديدة'), icon: 'handshake', tone: 'teal', path: '/finance/settlements', filters: { create: '1' }, show: canSettle && settlementsOn },
    { key: 'cod', label: tr('COD', 'التحصيل'), icon: 'wallet', tone: 'info', path: '/oms/cod', show: hasMoney },
    { key: 'carrier', label: tr('Carrier costs', 'تكاليف الشحن'), icon: 'truck', tone: 'violet', path: '/finance/carrier-costs', show: hasMoney },
    { key: 'settlements', label: tr('Settlements', 'التسويات'), icon: 'receipt', tone: 'blue', path: '/finance/settlements', show: settlementsOn },
    { key: 'attention', label: tr('Needs attention', 'يحتاج انتباهاً'), icon: 'alert', tone: 'warning', path: '/finance/needs-attention', show: hasMoney },
    { key: 'inbound', label: tr('New inbound', 'وارد جديد'), icon: 'inbound', tone: 'orange', path: '/orders/inbound/new', show: canCreate },
    { key: 'outbound', label: tr('New outbound', 'صادر جديد'), icon: 'outbound', tone: 'fuchsia', path: '/orders/outbound/new', show: canCreate },
  ];

  return (
    <Page>
      <PageHead
        title={tr('Dashboard', 'لوحة التحكم')}
        subtitle={tr('Orders and money. Press a figure to open its list.', 'الطلبات والأموال. اضغط على أي رقم لفتح قائمته.')}
      />
      <div className="ed-dash">
        <div className="ed-dash-filters">
          <PillTabs
            label={tr('Period', 'الفترة')}
            items={PERIODS.map((p) => ({ value: p, label: tr(...PERIOD_LABELS[p]) }))}
            value={period}
            onChange={(p) =>
              setFilter({
                period: p === 'month' ? '' : p,
                from: p === 'custom' ? range.from : '',
                to: p === 'custom' ? range.to : '',
              })
            }
          />
          {period === 'custom' ? (
            <>
              <Input type="date" aria-label={tr('From', 'من')} value={range.from} onChange={(e) => setFilter({ from: e.target.value })} />
              <Input type="date" aria-label={tr('To', 'إلى')} value={range.to} onChange={(e) => setFilter({ to: e.target.value })} />
            </>
          ) : null}
          <ClientFilterSelect
            label={tr('Client', 'العميل')}
            allLabel={tr('All clients', 'كل العملاء')}
            clients={companies.data}
            value={companyId}
            onChange={(id) => setFilter({ companyId: id })}
          />
        </div>

        {dashboard.isError ? (
          <Alert tone="danger" title={tr('The dashboard could not be loaded.', 'تعذر تحميل لوحة التحكم.')} testId="dashboard-error">
            <Button size="sm" onClick={() => void dashboard.refetch()}>
              {tr('Try again', 'حاول مجدداً')}
            </Button>
          </Alert>
        ) : null}
        {dashboard.isLoading ? (
          <p role="status" data-testid="dashboard-loading">{tr('Loading…', 'جارٍ التحميل…')}</p>
        ) : null}

        {data?.money ? <MoneySections money={data.money} go={go} companyId={companyId} /> : null}

        {data && showOms ? (
          <>
            <Card title={tr('OMS orders by status', 'طلبات OMS حسب الحالة')} sub={tr('Orders created in the period.', 'الطلبات المنشأة خلال الفترة.')} testId="dashboard-oms">
              <div className="ed-card-body">
                <StatusCards
                  label={tr('OMS orders by status', 'طلبات OMS حسب الحالة')}
                  items={[
                    { value: '', label: tr('All', 'الكل'), count: data.orders.total, tone: 'neutral', icon: 'grid' },
                    ...OMS_STATUSES.map<StatusCardItem>((s) => ({
                      value: s.value,
                      label: tr(...s.label),
                      count: data.orders.byStatus[s.value] ?? 0,
                      tone: s.tone,
                      icon: s.icon,
                    })),
                  ]}
                  value="__none"
                  onChange={(status) => openOms(status)?.()}
                />
              </div>
            </Card>
            <Delivery data={data} openOms={openOms} />
            {data.carriers ? (
              <CarrierPerformanceCard
                data={data.carriers}
                open={(status, carrier) => go('/orders/oms', { ...dated(status), dateMode: 'created', carrier })}
              />
            ) : null}
          </>
        ) : null}

        {data ? (
          <div className="ed-dash-cols">
            {showWms ? (
              <>
                <StatusList testId="dashboard-inbound" title={tr('Inbound orders', 'طلبات الوارد')} counts={data.inbound} labels={INBOUND_LABELS} open={openList('/orders/inbound')} />
                <StatusList testId="dashboard-outbound" title={tr('Outbound orders', 'طلبات الصادر')} counts={data.outbound} labels={OUTBOUND_LABELS} open={openList('/orders/outbound')} />
                <StatusList testId="dashboard-warehouse-returns" title={tr('Warehouse returns', 'مرتجعات المستودع')} counts={data.warehouseReturns} labels={WAREHOUSE_RETURN_LABELS} open={openList('/returns')} />
              </>
            ) : null}
            {showOms ? (
              <StatusList testId="dashboard-oms-returns" title={tr('OMS returns', 'مرتجعات OMS')} counts={data.omsReturns} labels={OMS_RETURN_LABELS} open={openList('/oms/returns')} />
            ) : null}
          </div>
        ) : null}

        {/* The roles of the quote endpoint (POST /shipping/rates). */}
        {role === 'super_admin' || role === 'wh_manager' ? (
          <ShippingFeeCalculator companyId={companyId} canSeeOurFee={role === 'super_admin'} />
        ) : null}

        {data ? (
          <Card title={tr('Quick actions', 'إجراءات سريعة')} testId="dashboard-actions">
            <div className="ed-card-body ed-dash-actions">
              {actions
                .filter((a) => a.show && can(a.path))
                .map((a) => (
                  <Button key={a.key} tone={a.tone} icon={a.icon} data-testid={`dashboard-action-${a.key}`} onClick={go(a.path, a.filters)}>
                    {a.label}
                  </Button>
                ))}
            </div>
          </Card>
        ) : null}
      </div>
    </Page>
  );
}

function MoneySections({ money, go, companyId }: {
  money: NonNullable<BusinessDashboard['money']>;
  go: (path: string, filters?: Record<string, string>) => Open;
  companyId: string;
}) {
  const settlements = (status: string) => go('/finance/settlements', { status, companyId });
  const cod = (status: string) => go('/oms/cod', { status, companyId, createdFrom: '', createdTo: '' });
  const outstanding = tr('All outstanding, any period.', 'كل المستحق، بغض النظر عن الفترة.');
  const unpaid = money.carrierUnpaid;
  const dollarOnly = (f: { dollarOrdersOnly?: boolean }) => (f.dollarOrdersOnly ? ` ${tr('USD orders only.', 'طلبات الدولار فقط.')}` : '');
  const fx = money.exchangeRate;
  const parts: Array<{ key: string; label: string; value: string; tone: Tone }> = money.settlementsEnabled
    ? [
        { key: 'subscription', label: tr('Subscription', 'الاشتراك'), value: money.profit.subscription, tone: 'violet' },
        { key: 'fulfillment', label: tr('Fulfillment', 'التجهيز'), value: money.profit.fulfillment, tone: 'blue' },
        { key: 'shipping', label: tr('Shipping', 'الشحن'), value: money.profit.shipping, tone: 'teal' },
        { key: 'codFee', label: tr('COD fee', 'رسوم التحصيل'), value: money.profit.codFee, tone: 'success' },
        { key: 'carrierCost', label: tr('Less carrier cost', 'ناقص تكلفة الشحن'), value: money.profit.carrierCost, tone: 'danger' },
      ]
    : [];
  const largest = Math.max(0, ...parts.map((p) => Math.abs(Number(p.value))));

  return (
    <>
      {!money.settlementsEnabled ? (
        <Alert tone="info" title={tr('Settlements are switched off, so owed amounts and profit are not shown.', 'التسويات متوقفة، لذلك لا تظهر المبالغ المستحقة ولا الربح.')} />
      ) : null}
      <div className="ed-dash-kpis" data-testid="dashboard-money">
        {money.settlementsEnabled ? (
          <>
            <Kpi testId="kpi-owed-to-clients" tone="warning" icon="send" title={tr('We owe clients', 'مستحق للعملاء علينا')} value={figure(money.owedToClients)} hint={`${num(money.owedToClients.count)} ${tr('issued settlements.', 'تسوية صادرة.')} ${outstanding}`} onClick={settlements('issued')} />
            <Kpi testId="kpi-owed-by-clients" tone="info" icon="inbox" title={tr('Clients owe us', 'مستحق لنا على العملاء')} value={figure(money.owedByClients)} hint={`${num(money.owedByClients.count)} ${tr('issued settlements.', 'تسوية صادرة.')} ${outstanding}`} onClick={settlements('issued')} />
          </>
        ) : null}
        <Kpi
          testId="kpi-owed-to-carriers"
          tone="violet"
          icon="truck"
          title={tr('We owe carriers', 'مستحق للناقلين')}
          value={
            unpaid.totals.length
              ? unpaid.totals.map((t) => (
                  <span key={t.currency} style={{ display: 'block' }}>
                    <bdi>{moneyText(t.amount, t.currency, isArabicUi() ? 'ar' : 'en')}</bdi>
                  </span>
                ))
              : usd('0')
          }
          hint={`${outstanding}${unpaid.withoutCost ? ` ${num(unpaid.withoutCost)} ${tr('shipments have no cost yet.', 'شحنة بلا تكلفة بعد.')}` : ''}${dollarOnly(unpaid)}`}
          onClick={go('/finance/carrier-costs', { paidStatus: 'unpaid', search: '', providerCode: '' })}
        />
        {money.settlementsEnabled ? (
          <Kpi
            testId="kpi-profit"
            tone={Number(money.profit.profit) < 0 ? 'danger' : 'success'}
            icon="coins"
            title={tr('Profit in the period', 'الربح خلال الفترة')}
            value={usd(money.profit.profit)}
            hint={`${tr('Issued and settled settlements, by issue date.', 'التسويات الصادرة والمسددة حسب تاريخ الإصدار.')}${dollarOnly(money.profit)}`}
            onClick={settlements('all')}
          />
        ) : null}
        <Kpi
          testId="kpi-exchange-rate"
          tone="neutral"
          icon="badge-dollar"
          title={tr("Today's exchange rate", 'سعر الصرف اليوم')}
          value={fx ? <bdi>{tr(`1 USD = ${rateText(fx.newSypPerUsd)} SYP`, `1 دولار = ${ltrText(`${rateText(fx.newSypPerUsd)} SYP`)}`)}</bdi> : tr('Not set', 'غير محدد')}
          hint={fx?.updatedAt ? `${tr('Last updated', 'آخر تحديث')} ${formatDate(fx.updatedAt, isArabicUi())}` : undefined}
          onClick={go('/shipping/companies')}
        />
        {money.settlementsEnabled ? (
          <>
            <Kpi testId="kpi-cod-pending" tone="warning" icon="hourglass" title={tr('COD pending', 'تحصيل معلق')} value={figure(money.pendingCod)} hint={`${num(money.pendingCod.count)} ${tr('records.', 'سجل.')} ${outstanding}`} onClick={cod('pending')} />
            <Kpi testId="kpi-cod-available" tone="success" icon="wallet" title={tr('COD available', 'تحصيل متاح')} value={figure(money.availableCod)} hint={`${tr('Not on a settlement yet', 'غير مضاف إلى تسوية بعد')} (${num(money.availableCod.count)}). ${tr('On open settlements', 'ضمن تسويات مفتوحة')}: ${figureLines(money.codOnOpenSettlements, isArabicUi()).map((l) => l.text + l.note).join(' · ')}`} onClick={cod('available')} />
          </>
        ) : null}
      </div>

      {money.settlementsEnabled ? (
        <Card
          title={tr('Profit distribution', 'توزيع الربح')}
          sub={`${tr('Client fees', 'رسوم العملاء')} ${usd(money.profit.fees)} − ${tr('carrier cost', 'تكلفة الشحن')} ${usd(money.profit.carrierCost)} = ${usd(money.profit.profit)}.${dollarOnly(money.profit)}`}
          testId="dashboard-profit"
        >
          <div className="ed-card-body ed-dash">
            <div className="ed-dash-dist">
              {parts.map((p) => (
                <DistRow key={p.key} label={p.label} value={p.value} tone={p.tone} width={largest ? (Math.abs(Number(p.value)) / largest) * 100 : 0} />
              ))}
            </div>
            {money.profit.linesMissingCarrierCost ? (
              <Alert tone="warning">
                {tr(
                  `${money.profit.linesMissingCarrierCost} billed lines have no carrier cost, so the profit is higher than the real one.`,
                  `${money.profit.linesMissingCarrierCost} بند مفوتر بلا تكلفة شحن، لذلك الربح المعروض أعلى من الحقيقي.`,
                )}
              </Alert>
            ) : null}
            <button type="button" className="ed-dash-link" data-testid="dashboard-not-billed" disabled={!settlements('draft')} onClick={settlements('draft')}>
              {tr('Not billed yet (fees in drafts, any period)', 'لم تُفوتر بعد (رسوم المسودات، كل الفترات)')}: <b className="ed-num">{usd(money.notBilled.fees)}</b>{dollarOnly(money.notBilled)}
            </button>
          </div>
        </Card>
      ) : null}
    </>
  );
}

function DistRow({ label, value, tone, width }: { label: string; value: string; tone: Tone; width: number }) {
  return (
    <>
      <span>{label}</span>
      <span className="ed-dash-bar" data-tone={tone} aria-hidden="true">
        <i style={{ width: `${width}%` }} />
      </span>
      <b className="ed-num" dir="ltr">{usd(value)}</b>
    </>
  );
}

function Delivery({ data, openOms }: { data: BusinessDashboard; openOms: (status: string, client?: string) => Open }) {
  const { delivery, clients } = data;
  const link = (label: ReactNode, onClick: Open) => (
    <button type="button" className="ed-dash-link ed-num" disabled={!onClick} onClick={onClick}>
      {label}
    </button>
  );
  return (
    <Card
      title={tr('Delivery success', 'نجاح التسليم')}
      sub={tr('Delivered ÷ (delivered + returned), for orders created in the period.', 'المسلّم ÷ (المسلّم + المرتجع) للطلبات المنشأة خلال الفترة.')}
      testId="dashboard-delivery"
    >
      <div className="ed-card-body ed-dash">
        <div className="ed-dash-bar" role="img" aria-label={`${tr('Success rate', 'نسبة النجاح')} ${rate(delivery.successRate)}`}>
          <i data-tone="success" style={{ width: `${delivery.successRate ?? 0}%` }} />
          <i data-tone="orange" style={{ width: `${delivery.returnRate ?? 0}%` }} />
        </div>
        <div className="ed-dash-actions">
          {link(`${tr('Delivered', 'تم التسليم')}: ${num(delivery.delivered)} (${rate(delivery.successRate)})`, openOms('delivered'))}
          {link(`${tr('Returned', 'مرتجع')}: ${num(delivery.returned)} (${rate(delivery.returnRate)})`, openOms('returned'))}
        </div>
      </div>
      {clients.length ? (
        <div className="ed-table-scroll">
          <table className="ed-table">
            <thead>
              <tr>
                <th>{tr('Client', 'العميل')}</th>
                <th className="ed-right">{tr('Orders', 'الطلبات')}</th>
                <th className="ed-right">{tr('Delivered', 'تم التسليم')}</th>
                <th className="ed-right">{tr('Returned', 'مرتجع')}</th>
                <th className="ed-right">{tr('Success', 'النجاح')}</th>
                <th className="ed-right">{tr('Return rate', 'نسبة الإرجاع')}</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((c) => (
                <tr key={c.companyId}>
                  <td>{link(c.name, openOms('', c.companyId))}</td>
                  <td className="ed-right">{link(num(c.total), openOms('', c.companyId))}</td>
                  <td className="ed-right">{link(num(c.delivered), openOms('delivered', c.companyId))}</td>
                  <td className="ed-right">{link(num(c.returned), openOms('returned', c.companyId))}</td>
                  <td className="ed-right ed-num">{rate(c.successRate)}</td>
                  <td className="ed-right ed-num">{rate(c.returnRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title={tr('No orders in this period', 'لا توجد طلبات في هذه الفترة')} />
      )}
    </Card>
  );
}
