import { useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { clientNotificationText } from '../../../shared/design-system-next/lib/notification-text-client';
import { sumPerCurrency, totalTexts, type CurrencyAmount } from '../../../shared/lib/currency-totals';
import { moneyText } from '../../../shared/lib/money-text';
import { useLegacyMoney } from '../components/LegacyMoney';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';

import { StatusBadge, Card, Alert, AdvancedFilterSection, Button, ListPageHeader, Skeleton, countNonEmptyFilters, FILTER_COMPACT_SELECT_CLASS, FILTER_FIELD_CONTROL_CLASS } from '@ds';

import { useAuth } from '../auth/AuthContext';
import { useClientOperationalAccess } from '../hooks/useClientOperationalAccess';
import { isLiraOrder } from '../lib/client-order-money';
import { isClientArabic } from '../lib/client-ui-language';
import {
  clientNotificationHref,
  fetchClientNotifications,
} from '../services/clientNotificationsService';
import {
  fetchClientCodReport,
  fetchClientOmsOrders,
  fetchClientOmsStatusSummary,
  type ClientOmsOrderStatus,
  type ClientOmsStatusSummary,
} from '../services/clientOmsOrdersService';
import { fetchClientInvoicesPage } from '../services/clientBillingService';
import { fetchClientProducts } from '../services/clientProductsService';
import { fetchClientOmsReturns } from '../services/clientOmsReturnsService';
import { fetchStockPage } from '../services/stockService';

/** Commercial OMS lifecycle buckets (plus legacy WMS-mirrored statuses). */
const WAITING = new Set<ClientOmsOrderStatus>([
  'draft',
  'waiting_for_confirmation',
  'confirmed_waiting_for_admin_approval',
  'pending_approval',
]);
/** In-fulfillment commercial Processing + historical warehouse-mirrored statuses. */
const PENDING_FULFILLMENT = new Set<ClientOmsOrderStatus>([
  'pending',
  'approved',
  'confirmed',
  'processing',
  'allocated',
  'picking',
  'packing',
  'ready_to_ship',
]);
// M1-01 (D-127): legacy 'shipped' / 'failed_delivery' rows count as Out for delivery.
const OUT_FOR_DELIVERY = new Set<ClientOmsOrderStatus>(['shipped', 'out_for_delivery', 'failed_delivery']);
const DELIVERED = new Set<ClientOmsOrderStatus>(['delivered', 'completed']);
/** True returns only — a failed delivery attempt is not a return. */
const RETURNED = new Set<ClientOmsOrderStatus>(['returned', 'return_pending_receipt']);
const CANCELLED_OR_FAILED = new Set<ClientOmsOrderStatus>(['cancelled', 'rejected']);
/** Still in flight — not delivered, return-received, or cancelled. */
const OPEN_OMS = new Set<ClientOmsOrderStatus>([
  ...WAITING,
  ...PENDING_FULFILLMENT,
  ...OUT_FOR_DELIVERY,
  'return_pending_receipt',
]);
/** Orders that need merchant/ops attention. */
const NEEDS_ATTENTION = new Set<ClientOmsOrderStatus>([
  'waiting_for_confirmation',
  'confirmed_waiting_for_admin_approval',
  'pending_approval',
]);

function sumStatuses(
  byStatus: Partial<Record<ClientOmsOrderStatus, number>> | undefined,
  bucket: Set<ClientOmsOrderStatus>,
): number {
  let n = 0;
  for (const status of bucket) {
    n += byStatus?.[status] ?? 0;
  }
  return n;
}

function bucketStatusCounts(summary: ClientOmsStatusSummary | undefined) {
  const byStatus = summary?.byStatus ?? {};
  return {
    unprocessed: sumStatuses(byStatus, WAITING),
    processing: sumStatuses(byStatus, PENDING_FULFILLMENT),
    out: sumStatuses(byStatus, OUT_FOR_DELIVERY),
    delivered: sumStatuses(byStatus, DELIVERED),
    returned: sumStatuses(byStatus, RETURNED),
    cancelled: sumStatuses(byStatus, CANCELLED_OR_FAILED),
  };
}

function toYmd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function startOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function endOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
}

function pct(part: number, total: number): string {
  if (total === 0) return '0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

type CodReport = { items: Array<{ codAmount: string | null; currency?: string | null }>; summary?: { totals?: CurrencyAmount[] } };

/** D-181: one total per currency, never added. The server's cover the whole filtered set; the rows only as a fallback. */
function codTotal(data: CodReport | undefined): CurrencyAmount[] {
  return data?.summary?.totals ?? sumPerCurrency((data?.items ?? []).map((r) => ({ currency: r.currency || 'USD', amount: Number(r.codAmount) || 0 })));
}

function formatMoney(amount: number, currency: string | null | undefined, locale: string): string {
  const cur = currency?.trim() || '';
  const n = amount.toLocaleString(locale, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return cur ? `${n} ${cur}` : n;
}

function inventoryStatus(available: number, threshold: number): 'available' | 'low' | 'out' {
  if (available <= 0) return 'out';
  const lowAt = threshold > 0 ? threshold : 5;
  if (available <= lowAt) return 'low';
  return 'available';
}

function tr(label: string, isArabic: boolean): string {
  if (!isArabic) return label;
  const ar: Record<string, string> = {
    Dashboard: 'لوحة التحكم',
    'Welcome back': 'مرحبًا بعودتك',
    'New order': 'طلب جديد',
    'View COD': 'عرض التحصيل',
    'Open OMS orders': 'الطلبات الإلكترونية المفتوحة',
    'Not yet delivered or closed': 'لم تُسلَّم أو تُغلق بعد',
    'Current obligation': 'الالتزام الحالي',
    'Unpaid and draft invoices': 'فواتير غير مدفوعة',
    'Unpaid invoices': 'فواتير غير مدفوعة',
    'Awaiting payment': 'بانتظار الدفع',
    'No outstanding invoices': 'لا توجد فواتير مستحقة',
    'Sellable stock': 'المخزون القابل للبيع',
    'Units available to sell': 'وحدات متاحة للبيع',
    'Low-stock SKUs': 'أصناف منخفضة المخزون',
    'Cash on delivery': 'الدفع عند الاستلام',
    'Ready vs pending': 'جاهز مقابل معلّق',
    'Collected, with the courier': 'محصّلة مع المندوب',
    'View cash on delivery': 'عرض الدفع عند الاستلام',
    'Order movement': 'حركة الطلبات',
    'Last 7 days': 'آخر 7 أيام',
    'Order summary': 'ملخص الطلبات',
    'Where are my orders?': 'أين طلباتي؟',
    Unprocessed: 'غير معالج',
    Waiting: 'بانتظار الموافقة',
    Pending: 'قيد الانتظار',
    Processing: 'قيد المعالجة',
    'Out for delivery': 'خارج للتسليم',
    Delivered: 'تم التسليم',
    Returned: 'مرتجع',
    Cancelled: 'ملغي',
    'This month': 'هذا الشهر',
    'Last month': 'الشهر الماضي',
    All: 'الكل',
    'Sales channel': 'قناة البيع',
    'Live inventory': 'المخزون الحالي',
    'What inventory do I have?': 'ما المخزون المتاح لدي؟',
    Product: 'المنتج',
    SKU: 'رمز SKU',
    Available: 'المتاح',
    Reserved: 'المحجوز',
    Status: 'الحالة',
    'In stock': 'متوفر',
    'Low stock': 'مخزون منخفض',
    'Out of stock': 'نفد المخزون',
    'View all': 'عرض الكل',
    'Orders needing attention': 'طلبات تحتاج متابعة',
    'Unprocessed orders and similar exceptions':
      'طلبات غير معالجة واستثناءات مشابهة',
    Recipient: 'المستلم',
    Channel: 'القناة',
    Total: 'الإجمالي',
    'No orders yet': 'لا توجد طلبات بعد',
    'No orders need attention': 'لا توجد طلبات تحتاج متابعة',
    'No inventory rows': 'لا توجد صفوف مخزون',
    'Collected, ready to withdraw': 'محصّلة قابلة للسحب',
    'Delivered, collected and ready to transfer to you': 'مسلّمة ومحصّلة وجاهزة للتحويل إليك',
    'Still with the courier': 'سُلّمت للزبون وقيمتها ما زالت مع المندوب',
    'Total COD': 'إجمالي الدفع عند الاستلام',
    'Collected and transferred': 'محصّلة ومحوّلة مسبقاً',
    'Delivered orders only': 'للطلبات المسلّمة فقط',
    Remitted: 'تم التحويل',
    'Delivered, collected and already transferred to you': 'مسلّمة ومحصّلة وتم تحويل مستحقاتها إليك',
    'Recent activity': 'النشاط الأخير',
    'What changed today?': 'ما الذي تغيّر اليوم؟',
    'No recent activity': 'لا يوجد نشاط حديث',
    'Could not load dashboard': 'تعذر تحميل لوحة التحكم',
    'From date': 'من تاريخ',
    'To date': 'إلى تاريخ',
    Retry: 'إعادة المحاولة',
    Order: 'طلب',
    Return: 'مرتجع',
    Payment: 'دفعة',
    'No data': 'لا توجد بيانات',
    'Total orders': 'إجمالي الطلبات',
  };
  return ar[label] ?? label;
}

function TopKpi({
  label,
  value,
  hint,
  icon,
  tone,
  loading,
  to,
}: {
  label: string;
  value: ReactNode;
  hint: string;
  icon: string;
  tone: 'emerald' | 'amber' | 'slate';
  loading: boolean;
  to: string;
}): ReactElement {
  const tones = {
    emerald: {
      card: 'border-border',
      bg: 'bg-brand-50 dark:bg-white/5',
      text: 'text-brand-600 dark:text-brand-400',
      value: 'text-brand-700 dark:text-brand-400',
    },
    amber: {
      card: 'border-status-danger-border bg-status-danger-bg/40',
      bg: 'bg-status-danger-bg',
      text: 'text-status-danger-fg',
      value: 'text-status-danger-fg',
    },
    slate: {
      card: 'border-border',
      bg: 'bg-surface-sunken',
      text: 'text-text-muted',
      value: 'text-text-strong',
    },
  }[tone];

  return (
    <Link to={to} className="no-underline block h-full">
      <Card padding="none" className={`p-5 h-full border ${tones.card}`} interactive>
        <div className="flex items-center gap-4">
          <div className={`w-12 h-12 rounded-xl ${tones.bg} flex items-center justify-center shrink-0`}>
            <i className={`fa-solid ${icon} ${tones.text} text-lg`} />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-text-muted">{label}</div>
            <div className={`text-3xl font-bold tabular-nums mt-1 ${tones.value}`}>
              {loading ? <Skeleton height={32} width={56} className="mt-1" /> : value}
            </div>
            <div className="text-[11px] text-text-faint mt-1">{hint}</div>
          </div>
        </div>
      </Card>
    </Link>
  );
}

function StatusCell({
  label,
  count,
  total,
  colorClass,
}: {
  label: string;
  count: number;
  total: number;
  colorClass: string;
}): ReactElement {
  return (
    <div className="min-w-0 text-center px-1.5 py-3 sm:px-2">
      <div className={`text-xl font-bold tabular-nums sm:text-2xl ${colorClass}`}>
        {count.toLocaleString()}
      </div>
      <div className="mt-1 text-[10px] font-semibold leading-snug text-text-muted sm:text-[11px]">
        {label}
      </div>
      <div className="mt-0.5 text-[10px] text-text-faint">{pct(count, total)}</div>
    </div>
  );
}

function FinanceCard({
  label,
  value,
  hint,
  icon,
  iconBg,
  iconText,
  emphasize,
  action,
  loading,
  to,
}: {
  label: string;
  value: ReactNode;
  hint: string;
  icon: string;
  iconBg: string;
  iconText: string;
  emphasize?: boolean;
  action?: ReactElement;
  loading: boolean;
  to?: string;
}): ReactElement {
  const inner = (
    <>
      <div className="flex items-center gap-3">
        <div className={`w-11 h-11 rounded-xl ${emphasize ? 'bg-cta shadow-md shadow-brand-600/30' : iconBg} flex items-center justify-center shrink-0`}>
          <i className={`fa-solid ${icon} ${emphasize ? 'text-on-brand' : iconText}`} />
        </div>
        <div className="min-w-0 flex-1">
          <div className={`text-[11px] font-semibold uppercase tracking-wide ${emphasize ? 'text-brand-800 dark:text-brand-300' : 'text-text-muted'}`}>
            {label}
          </div>
          <div className={`text-xl font-bold tabular-nums mt-0.5 ${emphasize ? 'text-brand-900 dark:text-brand-100' : 'text-text-strong'}`}>
            {loading ? <Skeleton height={24} width={72} className="mt-0.5" /> : value}
          </div>
          <div className={`text-[10px] mt-0.5 ${emphasize ? 'text-brand-700/80 dark:text-brand-300/80' : 'text-text-faint'}`}>{hint}</div>
        </div>
      </div>
    </>
  );

    return (
    <Card
      padding="none"
      className={`p-4 ${emphasize ? 'border-2 border-brand-500 bg-gradient-to-br from-brand-50/90 to-transparent dark:from-white/[0.04] shadow-lg shadow-brand-600/10' : ''}`}
      interactive
    >
      {to ? (
        <Link to={to} className="no-underline block">
        {inner}
      </Link>
      ) : (
        inner
      )}
      {action}
    </Card>
    );
}

export function DashboardPage(): ReactElement {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isArabic = isClientArabic();
  const t = (label: string) => tr(label, isArabic);
  const locale = isArabic ? 'ar' : 'en-US';
  const billingAccess = useClientOperationalAccess(isArabic);
  const displayName = user?.fullName?.trim() || user?.email || 'Client';

  const now = new Date();
  const defaultOrderFilters = {
    monthPreset: 'this' as 'this' | 'last',
    dateFrom: toYmd(startOfMonth(now)),
    dateTo: toYmd(endOfMonth(now)),
    storeChannel: '',
  };
  const [draftOrderFilters, setDraftOrderFilters] = useState(defaultOrderFilters);
  const [appliedOrderFilters, setAppliedOrderFilters] = useState(defaultOrderFilters);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const applyMonthDraft = (preset: 'this' | 'last') => {
    const base = preset === 'this' ? now : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    setDraftOrderFilters((prev) => ({
      ...prev,
      monthPreset: preset,
      dateFrom: toYmd(startOfMonth(base)),
      dateTo: toYmd(endOfMonth(base)),
    }));
  };

  const dateFrom = appliedOrderFilters.dateFrom;
  const dateTo = appliedOrderFilters.dateTo;
  const storeChannel = appliedOrderFilters.storeChannel;

  const orderFilters = useMemo(
    () => ({
      createdFrom: dateFrom,
      createdTo: dateTo,
      storeChannel: storeChannel.trim() || undefined,
    }),
    [dateFrom, dateTo, storeChannel],
  );

  const last7From = useMemo(() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 6);
    return toYmd(d);
  }, []);
  const last7To = toYmd(now);

  const ordersQuery = useQuery({ placeholderData: keepPreviousData,
    queryKey: ['client', 'dashboard', 'oms', orderFilters],
    queryFn: () => fetchClientOmsOrders({ ...orderFilters, limit: 50, offset: 0 }),
  });

  const statusSummaryQuery = useQuery({ placeholderData: keepPreviousData,
    queryKey: ['client', 'dashboard', 'oms-status-summary', orderFilters],
    queryFn: () => fetchClientOmsStatusSummary(orderFilters),
  });

  const openOmsSummaryQuery = useQuery({
    queryKey: ['client', 'dashboard', 'oms-open-summary', storeChannel],
    queryFn: () =>
      fetchClientOmsStatusSummary({
        storeChannel: storeChannel.trim() || undefined,
      }),
  });

  const movementSummaryQuery = useQuery({
    queryKey: ['client', 'dashboard', 'oms-7d-summary', last7From, last7To, storeChannel],
    queryFn: () =>
      fetchClientOmsStatusSummary({
        createdFrom: last7From,
        createdTo: last7To,
        storeChannel: storeChannel.trim() || undefined,
      }),
  });

  const productsQuery = useQuery({
    queryKey: ['client', 'dashboard', 'products'],
    queryFn: () => fetchClientProducts({ limit: 100, offset: 0 }),
  });

  const stockQuery = useQuery({
    queryKey: ['client', 'dashboard', 'stock'],
    queryFn: () => fetchStockPage({ limit: 200, offset: 0 }),
  });

  const codParams = useMemo(() => ({ dateFrom, dateTo }), [dateFrom, dateTo]);
  const codPendingQuery = useQuery({ placeholderData: keepPreviousData,
    queryKey: ['client', 'dashboard', 'cod-pending', codParams],
    queryFn: () => fetchClientCodReport({ ...codParams, codStatus: 'pending', limit: 500, offset: 0 }),
  });
  const codCollectedQuery = useQuery({ placeholderData: keepPreviousData,
    queryKey: ['client', 'dashboard', 'cod-collected', codParams],
    queryFn: () => fetchClientCodReport({ ...codParams, codStatus: 'collected', limit: 500, offset: 0 }),
  });
  const codRemittedQuery = useQuery({ placeholderData: keepPreviousData,
    queryKey: ['client', 'dashboard', 'cod-remitted', codParams],
    queryFn: () => fetchClientCodReport({ ...codParams, codStatus: 'settled', limit: 500, offset: 0 }),
  });

  const returnsQuery = useQuery({
    queryKey: ['client', 'dashboard', 'returns'],
    queryFn: () => fetchClientOmsReturns({ limit: 6, offset: 0 }),
  });
  const notificationsQuery = useQuery({
    queryKey: ['client', 'dashboard', 'notifications'],
    queryFn: () => fetchClientNotifications({ limit: 8, offset: 0 }),
  });
  // D-121: the invoice obligation belongs to the old money system.
  const legacyMoney = useLegacyMoney();
  const invoicesQuery = useQuery({
    queryKey: ['client', 'dashboard', 'invoices-obligation'],
    queryFn: () => fetchClientInvoicesPage({ limit: 200, offset: 0 }),
    enabled: legacyMoney.visible,
  });

  const orders = ordersQuery.data?.items ?? [];
  const openOmsCount = useMemo(
    () => sumStatuses(openOmsSummaryQuery.data?.byStatus, OPEN_OMS),
    [openOmsSummaryQuery.data],
  );
  const obligationInvoices = useMemo(
    () =>
      (invoicesQuery.data?.items ?? []).filter((inv) =>
        inv.status === 'unpaid' ||
        inv.status === 'open' ||
        inv.status === 'overdue',
      ),
    [invoicesQuery.data],
  );
  const obligationAmount = useMemo(
    () =>
      obligationInvoices.reduce((sum, inv) => {
        const raw = inv.grandTotal ?? inv.totalAmount;
        const n = Number(raw);
        return sum + (Number.isFinite(n) ? n : 0);
      }, 0),
    [obligationInvoices],
  );
  const obligationCount = obligationInvoices.length;
  const attentionOrders = useMemo(
    () =>
      orders
        .filter((o) => NEEDS_ATTENTION.has(o.status))
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .slice(0, 8),
    [orders],
  );

  const statusCounts = useMemo(
    () => bucketStatusCounts(statusSummaryQuery.data),
    [statusSummaryQuery.data],
  );

  const pieData = useMemo(() => {
    const counts = bucketStatusCounts(movementSummaryQuery.data);
    return [
      { name: t('Waiting'), value: counts.unprocessed, fill: '#F59E0B' },
      { name: t('Pending'), value: counts.processing, fill: '#3B82F6' },
      { name: t('Out for delivery'), value: counts.out, fill: '#8B5CF6' },
      { name: t('Delivered'), value: counts.delivered, fill: '#059669' },
      { name: t('Returned'), value: counts.returned, fill: '#EF4444' },
      { name: t('Cancelled'), value: counts.cancelled, fill: '#94A3B8' },
    ].filter((d) => d.value > 0);
  }, [movementSummaryQuery.data, isArabic]);

  const channelOptions = useMemo(() => {
    const channels = statusSummaryQuery.data?.storeChannels ?? [];
    return [{ value: '', label: t('All') }, ...channels.map((v) => ({ value: v, label: v }))];
  }, [statusSummaryQuery.data, isArabic]);

  const inventoryRows = useMemo(() => {
    const thresholdBySku = new Map<string, number>();
    for (const p of productsQuery.data?.items ?? []) {
      thresholdBySku.set(p.sku, Number(p.minStockThreshold) || 0);
    }
    const rows = (stockQuery.data?.items ?? []).map((s) => {
      const available = Number(s.available) || 0;
      const reserved = Number(s.reserved) || 0;
      const status = inventoryStatus(available, thresholdBySku.get(s.sku) ?? 0);
      return { productId: s.productId, name: s.productName, sku: s.sku, available, reserved, status };
    });
    rows.sort((a, b) => {
      const rank = { out: 0, low: 1, available: 2 };
      return rank[a.status] - rank[b.status] || b.available - a.available;
    });
    return rows.slice(0, 8);
  }, [stockQuery.data, productsQuery.data]);

  const sellableTotal = useMemo(
    () => (stockQuery.data?.items ?? []).reduce((acc, s) => acc + (Number(s.available) || 0), 0),
    [stockQuery.data],
  );
  const lowStockCount = useMemo(() => {
    const thresholdBySku = new Map<string, number>();
    for (const p of productsQuery.data?.items ?? []) {
      thresholdBySku.set(p.sku, Number(p.minStockThreshold) || 0);
    }
    let n = 0;
    for (const s of stockQuery.data?.items ?? []) {
      const st = inventoryStatus(Number(s.available) || 0, thresholdBySku.get(s.sku) ?? 0);
      if (st === 'low' || st === 'out') n += 1;
    }
    return n;
  }, [stockQuery.data, productsQuery.data]);

  const totalOrders = statusSummaryQuery.data?.total ?? 0;

  // Client report 2026-12-07: only delivered orders count (the API filters them), split into
  // collected and ready to withdraw, collected but still with the courier, and already transferred.
  // The server total covers every matching row (the lists below are capped at 500 rows).
  const pendingCod = codTotal(codPendingQuery.data);
  const collectedCod = codTotal(codCollectedQuery.data);
  // 'settled' = transferred through a settlement or paid out before settlements (both portal statuses).
  const remittedCod = codTotal(codRemittedQuery.data);
  const totalCod = sumPerCurrency([...pendingCod, ...collectedCod, ...remittedCod]);
  // Dollars alone look as before; with SYP every amount is written with its own currency.
  const codTexts = (totals: CurrencyAmount[]): string[] => {
    const rows = totals.length ? totals : totalCod.length === 1 ? [{ ...totalCod[0], amount: 0 }] : [];
    if (!rows.length) return ['0'];
    return totalCod.every((c) => c.currency === 'USD') ? rows.map((c) => formatMoney(Number(c.amount), 'USD', locale)) : totalTexts(rows, isArabic);
  };
  const codLines = (totals: CurrencyAmount[]) => codTexts(totals).map((text) => <div key={text}><bdi>{text}</bdi></div>);

  const activityItems = useMemo(() => {
    const items: Array<{
      id: string;
      kind: string;
      title: string;
      subtitle: string;
      at: string;
      href?: string;
      status?: string;
    }> = [];
    for (const o of orders.slice(0, 5)) {
      items.push({
        id: `o-${o.id}`,
        kind: t('Order'),
        title: o.orderNumber,
        subtitle: `${o.recipientName || '—'} · ${o.storeChannel || '—'}`,
        at: o.updatedAt,
        href: `/ecommerce-orders/${o.id}`,
        status: o.status,
      });
    }
    for (const r of returnsQuery.data?.items ?? []) {
      items.push({
        id: `r-${r.id}`,
        kind: t('Return'),
        title: r.returnNumber,
        subtitle: r.status,
        at: r.createdAt,
        href: `/ecommerce-orders/returns/${r.id}`,
        status: r.status,
      });
    }
    for (const n of notificationsQuery.data?.items ?? []) {
      items.push({
        id: `n-${n.id}`,
        kind: n.type.includes('cod') || n.type.includes('payment') ? t('Payment') : t('Order'),
        title: clientNotificationText(n, isArabic).title,
        subtitle: clientNotificationText(n, isArabic).body,
        at: n.createdAt,
        href: clientNotificationHref(n),
      });
    }
    items.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    return items.slice(0, 8);
  }, [orders, returnsQuery.data, notificationsQuery.data, isArabic]);

  const loading = ordersQuery.isPending || productsQuery.isPending;
  const loadingOpenOms = openOmsSummaryQuery.isPending;
  const loadingObligation = invoicesQuery.isPending;
  const loadingCod =
    codPendingQuery.isPending || codCollectedQuery.isPending || codRemittedQuery.isPending;

  return (
    <div className="ds5-text space-y-5 animate-enter">
      <ListPageHeader
        icon="fa-chart-line"
        title={t('Dashboard')}
        subtitle={
          <>
            {t('Welcome back')}, <span className="font-medium text-text-body">{displayName}</span>
          </>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="md"
              disabled={!billingAccess.operationalAllowed}
              onClick={() => navigate('/ecommerce-orders')}
              startIcon={<i className="fa-solid fa-plus text-xs" aria-hidden="true" />}
            >
              {t('New order')}
            </Button>
            <Button
              variant="secondary"
              size="md"
              onClick={() => navigate('/my-profits')}
              startIcon={
                <i className="fa-solid fa-money-bill-wave text-brand-600 dark:text-brand-400 text-xs" aria-hidden="true" />
              }
            >
              {t('View cash on delivery')}
            </Button>
        </div>
        }
      />

      {ordersQuery.isError || statusSummaryQuery.isError ? (
        <Alert
          variant="error"
          title={t('Could not load dashboard')}
          action={
            <Alert.Action
              variant="error"
              onClick={() => {
                void ordersQuery.refetch();
                void statusSummaryQuery.refetch();
              }}
            >
              {t('Retry')}
            </Alert.Action>
          }
        />
      ) : null}

      {/* Exception-first KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <TopKpi
          label={t('Open OMS orders')}
          value={openOmsCount.toLocaleString(locale)}
          hint={t('Not yet delivered or closed')}
          icon="fa-cart-shopping"
          tone="slate"
          loading={loadingOpenOms}
          to="/ecommerce-orders"
        />
        {legacyMoney.visible ? (
          <TopKpi
            label={t('Current obligation')}
            value={formatMoney(obligationAmount, 'USD', locale)}
            hint={
              obligationCount > 0
                ? `${obligationCount.toLocaleString(locale)} · ${t('Awaiting payment')}`
                : t('No outstanding invoices')
            }
            icon="fa-file-invoice-dollar"
            tone={obligationAmount > 0 ? 'amber' : 'slate'}
            loading={loadingObligation}
            to="/invoices"
          />
        ) : null}
        <TopKpi
          label={t('Sellable stock')}
          value={sellableTotal.toLocaleString(locale)}
          hint={
            lowStockCount > 0
              ? `${lowStockCount.toLocaleString(locale)} ${t('Low-stock SKUs')}`
              : t('Units available to sell')
          }
          icon="fa-boxes-stacked"
          tone="emerald"
          loading={loading || stockQuery.isPending}
          to="/products"
        />
        <TopKpi
          label={t('Cash on delivery')}
          value={codLines(collectedCod)}
          hint={`${t('Collected, with the courier')}: ${codTexts(pendingCod).join(' · ')}`}
          icon="fa-money-bill-wave"
          tone="slate"
          loading={loadingCod}
          to="/my-profits"
        />
      </div>

      {/* ✓ KEEP — Order movement pie + Order summary status row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <Card padding="none" className="xl:col-span-4 p-5">
          <div className="mb-3">
            <h2 className="text-base font-bold text-text-strong">{t('Order movement')}</h2>
            <p className="text-xs text-text-muted mt-0.5">{t('Last 7 days')}</p>
              </div>
          <div className="h-52">
            {pieData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-text-faint">{t('No data')}</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={74}
                    paddingAngle={2}
                    stroke="none"
                  >
                    {pieData.map((entry) => (
                      <Cell key={entry.name} fill={entry.fill} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      borderRadius: 10,
                      border: '1px solid var(--border-default)',
                      background: 'var(--surface-panel)',
                      color: 'var(--text-strong)',
                      fontSize: 12,
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
          <ul className="mt-2 space-y-1.5">
            {pieData.map((row) => (
              <li key={row.name} className="flex justify-between text-xs text-text-body">
                <span className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full" style={{ background: row.fill }} />
                  {row.name}
                </span>
                <span className="font-semibold tabular-nums">{row.value}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card padding="none" className="xl:col-span-8 p-5">
          <div className="mb-4">
            <h2 className="text-base font-bold text-text-strong">{t('Order summary')}</h2>
            <p className="text-xs text-text-muted mt-0.5">{t('Where are my orders?')}</p>
          </div>
          <AdvancedFilterSection
              className="mb-0"
              advancedOpen={advancedOpen}
              onAdvancedOpenChange={setAdvancedOpen}
              isArabic={isArabic}
              loading={statusSummaryQuery.isFetching}
              activeCount={countNonEmptyFilters(
                {
                  dateFrom: appliedOrderFilters.dateFrom,
                  dateTo: appliedOrderFilters.dateTo,
                  storeChannel: appliedOrderFilters.storeChannel,
                },
                ['storeChannel'],
              )}
              onApply={() => setAppliedOrderFilters({ ...draftOrderFilters })}
              onReset={() => {
                setDraftOrderFilters(defaultOrderFilters);
                setAppliedOrderFilters(defaultOrderFilters);
                setAdvancedOpen(false);
              }}
              compact={
                <div className="flex flex-wrap items-end gap-2">
                  <select
                    value={draftOrderFilters.monthPreset}
                    onChange={(e) => applyMonthDraft(e.target.value as 'this' | 'last')}
                    className={FILTER_COMPACT_SELECT_CLASS}
                  >
                    <option value="this">{t('This month')}</option>
                    <option value="last">{t('Last month')}</option>
                  </select>
                  <select
                    value={draftOrderFilters.storeChannel}
                    onChange={(e) =>
                      setDraftOrderFilters((prev) => ({ ...prev, storeChannel: e.target.value }))
                    }
                    className={FILTER_COMPACT_SELECT_CLASS}
                    aria-label={t('Sales channel')}
                  >
                    {channelOptions.map((o) => (
                      <option key={o.value || 'all'} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
              }
            >
              <div className="min-w-0">
                <label className="mb-1 block text-xs font-semibold text-text-muted">{t('From date')}</label>
                <input
                  type="date"
                  value={draftOrderFilters.dateFrom}
                  onChange={(e) =>
                    setDraftOrderFilters((prev) => ({ ...prev, dateFrom: e.target.value }))
                  }
                  className={FILTER_FIELD_CONTROL_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-xs font-semibold text-text-muted">{t('To date')}</label>
                <input
                  type="date"
                  value={draftOrderFilters.dateTo}
                  onChange={(e) =>
                    setDraftOrderFilters((prev) => ({ ...prev, dateTo: e.target.value }))
                  }
                  className={FILTER_FIELD_CONTROL_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-xs font-semibold text-text-muted">{t('Sales channel')}</label>
                <select
                  value={draftOrderFilters.storeChannel}
                  onChange={(e) =>
                    setDraftOrderFilters((prev) => ({ ...prev, storeChannel: e.target.value }))
                  }
                  className={FILTER_FIELD_CONTROL_CLASS}
                >
                  {channelOptions.map((o) => (
                    <option key={o.value || 'all'} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </AdvancedFilterSection>
          <div className="grid grid-cols-3 rounded-xl border border-border-subtle bg-surface-card-muted md:grid-cols-7 md:divide-x md:divide-border-subtle md:rtl:divide-x-reverse">
            <StatusCell label={t('Total orders')} count={totalOrders} total={totalOrders || 1} colorClass="text-text-strong" />
            <StatusCell label={t('Waiting')} count={statusCounts.unprocessed} total={totalOrders || 1} colorClass="text-amber-600 dark:text-amber-400" />
            <StatusCell label={t('Pending')} count={statusCounts.processing} total={totalOrders || 1} colorClass="text-blue-600 dark:text-blue-400" />
            <StatusCell label={t('Out for delivery')} count={statusCounts.out} total={totalOrders || 1} colorClass="text-violet-600 dark:text-violet-400" />
            <StatusCell label={t('Delivered')} count={statusCounts.delivered} total={totalOrders || 1} colorClass="text-brand-600 dark:text-brand-400" />
            <StatusCell label={t('Returned')} count={statusCounts.returned} total={totalOrders || 1} colorClass="text-rose-600 dark:text-rose-400" />
            <StatusCell label={t('Cancelled')} count={statusCounts.cancelled} total={totalOrders || 1} colorClass="text-text-muted" />
          </div>
        </Card>
      </div>

      {/* ✕ REPLACE — was Client Order Performance table → Live inventory (OMS / merchant) */}
      <Card padding="none" className="overflow-hidden">
        <div className="p-5 border-b border-border-subtle flex items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-text-strong">{t('Live inventory')}</h2>
            <p className="text-xs text-text-muted mt-0.5">{t('What inventory do I have?')}</p>
          </div>
          <Link to="/products" className="text-xs font-semibold text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 no-underline">
            {t('View all')}
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface-card-muted text-[11px] uppercase text-text-muted font-semibold">
              <tr>
                <th className="px-5 py-3 text-start">{t('Product')}</th>
                <th className="px-5 py-3 text-start">{t('SKU')}</th>
                <th className="px-5 py-3 text-end">{t('Available')}</th>
                <th className="px-5 py-3 text-end">{t('Reserved')}</th>
                <th className="px-5 py-3 text-end">{t('Status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {stockQuery.isPending ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={`inv-sk-${i}`} className="animate-pulse">
                    <td className="px-5 py-3" colSpan={5}>
                      <Skeleton height={16} width="100%" />
                    </td>
                  </tr>
                ))
              ) : inventoryRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-text-faint">
                    {t('No inventory rows')}
                  </td>
                </tr>
              ) : (
                inventoryRows.map((row) => {
                  const badge =
                    row.status === 'out'
                      ? { label: t('Out of stock'), cls: 'bg-status-danger-bg text-status-danger-fg border-status-danger-border' }
                      : row.status === 'low'
                        ? { label: t('Low stock'), cls: 'bg-status-warning-bg text-status-warning-fg border-status-warning-border' }
                        : { label: t('In stock'), cls: 'bg-status-success-bg text-status-success-fg border-status-success-border' };
                  const initial = row.name.trim().charAt(0).toUpperCase() || '?';
                  return (
                    <tr
                      key={row.productId}
                      className="hover:bg-surface-hover cursor-pointer transition-colors"
                      onClick={() => navigate(`/products/${row.productId}`)}
                    >
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-lg bg-brand-100 dark:bg-white/10 text-brand-800 dark:text-brand-300 flex items-center justify-center text-sm font-bold shrink-0">
                            {initial}
                          </div>
                          <span className="font-medium text-text-strong truncate">{row.name}</span>
                        </div>
                      </td>
                      <td className="px-5 py-3 text-text-muted font-mono text-xs">{row.sku}</td>
                      <td className="px-5 py-3 text-end font-semibold tabular-nums text-text-strong">
                        {row.available.toLocaleString(locale)}
                      </td>
                      <td className="px-5 py-3 text-end tabular-nums text-text-muted">
                        {row.reserved.toLocaleString(locale)}
                      </td>
                      <td className="px-5 py-3 text-end">
                        <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold border ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ✕ REPLACE bottom chart | ✓ KEEP financial cards — OMS latest orders + finance stack */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <Card padding="none" className="xl:col-span-8 overflow-hidden">
          <div className="p-5 border-b border-border-subtle flex items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-text-strong">{t('Orders needing attention')}</h2>
              <p className="text-xs text-text-muted mt-0.5">
                {t('Unprocessed orders and similar exceptions')}
              </p>
            </div>
            <Link to="/ecommerce-orders" className="text-xs font-semibold text-brand-600 dark:text-brand-400 no-underline">
              {t('View all')}
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-card-muted text-[11px] uppercase text-text-muted font-semibold">
                <tr>
                  <th className="px-5 py-3 text-start">{t('Order')}</th>
                  <th className="px-5 py-3 text-start">{t('Recipient')}</th>
                  <th className="px-5 py-3 text-start">{t('Channel')}</th>
                  <th className="px-5 py-3 text-start">{t('Status')}</th>
                  <th className="px-5 py-3 text-end">{t('Total')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {attentionOrders.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-text-faint">
                      {t('No orders need attention')}
                    </td>
                  </tr>
                ) : (
                  attentionOrders.map((o) => (
                    <tr
                      key={o.id}
                      className="hover:bg-surface-hover cursor-pointer transition-colors"
                      onClick={() => navigate(`/ecommerce-orders/${o.id}`)}
                    >
                      <td className="px-5 py-3 font-semibold text-text-strong">{o.orderNumber}</td>
                      <td className="px-5 py-3 text-text-body">{o.recipientName || '—'}</td>
                      <td className="px-5 py-3 text-text-muted text-xs">{o.storeChannel || '—'}</td>
                      <td className="px-5 py-3">
                        <StatusBadge status={o.status} />
                      </td>
                      <td className="px-5 py-3 text-end font-semibold tabular-nums text-text-strong">
                        {o.total == null ? '—' : isLiraOrder(o.currency) ? <bdi>{moneyText(o.total, o.currency, isArabic ? 'ar' : 'en')}</bdi> : `${o.total} ${o.currency || ''}`.trim()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>

        {/* ✓ KEEP — Financial KPI stack (merchant COD lifecycle) */}
        <div className="xl:col-span-4 flex flex-col gap-3">
          <FinanceCard
            label={t('Collected, ready to withdraw')}
            value={codLines(collectedCod)}
            hint={t('Delivered, collected and ready to transfer to you')}
            icon="fa-sack-dollar"
            iconBg="bg-brand-50 dark:bg-white/5"
            iconText="text-brand-700 dark:text-brand-400"
            emphasize
            loading={loadingCod}
            to="/my-profits"
          />
          <FinanceCard
            label={t('Total COD')}
            value={codLines(totalCod)}
            hint={t('Delivered orders only')}
            icon="fa-money-bill-wave"
            iconBg="bg-brand-50 dark:bg-white/5"
            iconText="text-brand-700 dark:text-brand-400"
            loading={loadingCod}
            to="/my-profits"
          />
          <FinanceCard
            label={t('Collected, with the courier')}
            value={codLines(pendingCod)}
            hint={t('Still with the courier')}
            icon="fa-truck"
            iconBg="bg-surface-sunken"
            iconText="text-text-muted"
            loading={loadingCod}
            to="/my-profits"
          />
          <FinanceCard
            label={t('Collected and transferred')}
            value={codLines(remittedCod)}
            hint={t('Delivered, collected and already transferred to you')}
            icon="fa-building-columns"
            iconBg="bg-surface-sunken"
            iconText="text-text-muted"
            loading={loadingCod}
            to="/my-profits"
          />
        </div>
      </div>

      {/* OMS merchant activity feed */}
      <Card padding="none" className="overflow-hidden">
        <div className="p-5 border-b border-border-subtle">
          <h2 className="font-bold text-text-strong">{t('Recent activity')}</h2>
          <p className="text-xs text-text-muted mt-0.5">{t('What changed today?')}</p>
        </div>
        <div className="divide-y divide-border-subtle max-h-80 overflow-y-auto">
          {activityItems.length === 0 ? (
            <div className="p-8 text-center text-sm text-text-faint">{t('No recent activity')}</div>
          ) : (
            activityItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => item.href && navigate(item.href)}
                className={`w-full text-start p-4 hover:bg-surface-hover transition-colors ${item.href ? 'cursor-pointer' : ''}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-[10px] font-bold uppercase text-brand-700 dark:text-brand-400 bg-brand-50 dark:bg-white/5 px-1.5 py-0.5 rounded">
                        {item.kind}
                </span>
                      {item.status ? <StatusBadge status={item.status} /> : null}
                    </div>
                    <div className="text-sm font-semibold text-text-strong truncate">{item.title}</div>
                    <div className="text-xs text-text-muted mt-0.5 line-clamp-2">{item.subtitle}</div>
                  </div>
                  <div className="text-[10px] text-text-faint shrink-0 whitespace-nowrap">
                    {new Date(item.at).toLocaleDateString(locale)}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </Card>
    </div>
  );
}
