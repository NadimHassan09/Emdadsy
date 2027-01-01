import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import {
  Alert,
  Button,
  DATA_TABLE_LABELS_AR,
  DATA_TABLE_LABELS_EN,
  DataTable,
  EmptyState,
  Field,
  FilterBar,
  Icon,
  Input,
  Page,
  PageHead,
  PillTabs,
  Select,
  Sheet,
  StatusPill,
  SummaryStrip,
  relativeTime,
  type DataColumn,
  type FilterChip,
  type Tone,
} from '@ds5';

import { InventoryApi, type LedgerRow, type StockRow } from '../api/inventory';
import { ProductsApi, type ProductUom } from '../api/products';
import { WarehouseFilterSelect } from '../components/WarehouseFilterSelect';
import { QK } from '../constants/query-keys';
import {
  CHUNK_SIZE_STANDARD,
  useChunkedServerPagination,
} from '../hooks/useChunkedServerPagination';
import { useFilters } from '../hooks/useFilters';
import { useWarehouseFilter } from '../hooks/useWarehouseFilter';
import {
  fmtSignedDelta,
  ledgerEntryDetailPath,
  ledgerMovementCategory,
  ledgerMovementLabel,
  ledgerSignedChange,
} from '../lib/ledger-display';

const fmtQty = (s: string) => Number(s).toLocaleString(undefined, { maximumFractionDigits: 4 });

const UOM_LABELS: Record<ProductUom, string> = {
  piece: 'Piece',
  kg: 'Kilogram',
  litre: 'Litre',
  carton: 'Carton',
  pallet: 'Pallet',
  box: 'Box',
  roll: 'Roll',
};

function uomLabel(uom: ProductUom) {
  return UOM_LABELS[uom] ?? uom;
}

type TabId = 'overview' | 'inventory' | 'locations' | 'lots' | 'stock-movement';

const TABS: Array<{ id: TabId; en: string; ar: string }> = [
  { id: 'overview', en: 'Overview', ar: 'نظرة عامة' },
  { id: 'inventory', en: 'Inventory', ar: 'المخزون' },
  { id: 'locations', en: 'Locations', ar: 'المواقع' },
  { id: 'lots', en: 'Lots', ar: 'الدفعات' },
  { id: 'stock-movement', en: 'Stock Movement', ar: 'حركة المخزون' },
];

function StockStatusBadge({ status, isArabic }: { status: StockRow['status']; isArabic: boolean }) {
  const map: Record<StockRow['status'], { en: string; ar: string; tone: Tone }> = {
    available: { en: 'Available', ar: 'متاح', tone: 'success' },
    quarantined: { en: 'Quarantined', ar: 'حجر', tone: 'warning' },
    awaiting_putaway: {
      en: 'Awaiting putaway',
      ar: 'بانتظار التخزين',
      tone: 'info',
    },
  };
  const cfg = map[status] ?? map.available;
  return <StatusPill tone={cfg.tone}>{isArabic ? cfg.ar : cfg.en}</StatusPill>;
}

function ProductDetailField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function dayYmd(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

function rangeFromPreset(preset: string): { from: string; to: string } {
  const to = dayYmd();
  const d = new Date(`${to}T00:00:00.000Z`);
  const days =
    preset === '7' ? 6 : preset === '30' ? 29 : preset === '90' ? 89 : preset === '365' ? 364 : 29;
  d.setUTCDate(d.getUTCDate() - days);
  return { from: d.toISOString().slice(0, 10), to };
}

function StockLevelChart({
  points,
}: {
  points: Array<{ day: string; balance: number }>;
}) {
  const w = 640;
  const h = 220;
  const pad = { t: 16, r: 16, b: 28, l: 44 };
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;
  if (points.length === 0) {
    return <p className="ed-card-sub" style={{ padding: '40px 0', textAlign: 'center' }}>No stock history in this range.</p>;
  }
  const vals = points.map((p) => p.balance);
  const max = Math.max(...vals, 1);
  const min = Math.min(...vals, 0);
  const span = max - min || 1;
  const xAt = (i: number) =>
    pad.l + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const yAt = (v: number) => pad.t + innerH - ((v - min) / span) * innerH;
  const line = points.map((p, i) => `${xAt(i)},${yAt(p.balance)}`).join(' ');
  const area = `${pad.l},${pad.t + innerH} ${line} ${xAt(points.length - 1)},${pad.t + innerH}`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 'auto' }} role="img" aria-label="Stock over time">
      {[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const y = pad.t + innerH * (1 - f);
        return (
          <line key={f} x1={pad.l} x2={w - pad.r} y1={y} y2={y} stroke="var(--ed-border)" strokeWidth="1" />
        );
      })}
      <polygon fill="var(--ed-success-bg)" points={area} />
      <polyline fill="none" stroke="var(--ed-success-fg)" strokeWidth="2.5" points={line} />
      {points.length <= 14
        ? points.map((p, i) => (
            <text
              key={p.day}
              x={xAt(i)}
              y={h - 8}
              textAnchor="middle"
              fill="var(--ed-text-muted)"
              style={{ fontSize: 9 }}
            >
              {p.day.slice(5)}
            </text>
          ))
        : [0, Math.floor((points.length - 1) / 2), points.length - 1].map((i) => (
            <text
              key={points[i]!.day}
              x={xAt(i)}
              y={h - 8}
              textAnchor="middle"
              fill="var(--ed-text-muted)"
              style={{ fontSize: 9 }}
            >
              {points[i]!.day.slice(5)}
            </text>
          ))}
    </svg>
  );
}

function MovementQty({ row }: { row: LedgerRow }) {
  const n = ledgerSignedChange(row);
  const cat = ledgerMovementCategory(row.movementType, row.isOms);
  const tone =
    cat === 'outbound' || cat === 'oms' || n < 0
      ? 'danger'
      : cat === 'inbound' || cat === 'return' || n > 0
        ? 'success'
        : undefined;
  return (
    <span
      className="ed-num"
      data-tone={tone}
      style={{ fontWeight: 600, color: tone ? 'var(--ed-tone-fg)' : 'var(--ed-text)' }}
    >
      {fmtSignedDelta(n)}
    </span>
  );
}

type MovementDraft = {
  movementType: '' | 'inbound' | 'outbound' | 'oms' | 'return' | 'adjustment';
  createdFrom: string;
  createdTo: string;
  referenceSearch: string;
  operatorSearch: string;
  lotNumber: string;
  locationId: string;
  /** '' = every warehouse. */
  warehouseId: string;
};

export function InventoryProductDetailPage() {
  const { productId = '' } = useParams<{ productId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const warehouses = useWarehouseFilter(t('All warehouses', 'كل المستودعات'));

  const rawTabParam = searchParams.get('tab');
  const normalizedTabParam =
    rawTabParam === 'logs' || rawTabParam === 'movement' ? 'stock-movement' : rawTabParam;
  const activeTab: TabId = TABS.some((x) => x.id === normalizedTabParam)
    ? (normalizedTabParam as TabId)
    : 'overview';
  const setTab = (id: TabId) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', id);
    setSearchParams(next, { replace: true });
  };

  const product = useQuery({
    queryKey: [...QK.products, productId],
    queryFn: () => ProductsApi.get(productId),
    enabled: !!productId,
  });

  const stockFilterKey = useMemo(() => ({ productId }), [productId]);

  const fetchStockChunk = useCallback(
    (offset: number, limit: number) =>
      InventoryApi.stock({
        productId,
        offset,
        limit,
      }),
    [productId],
  );

  const stockTotals = useQuery({
    queryKey: [...QK.inventoryStock, 'totals', productId],
    queryFn: () =>
      InventoryApi.stock({ productId, limit: 1, offset: 0 }),
    enabled: !!productId,
    select: (res) => res.totals,
  });

  const stockPagination = useChunkedServerPagination<StockRow>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: stockFilterKey,
    fetchChunk: fetchStockChunk,
    rtQueryKeyPrefix: QK.inventoryStock,
    chunkQueryKeyPrefix: 'inventory-stock-chunk',
    enabled: !!productId,
  });

  const stockRows = useMemo(() => {
    return stockPagination.rows.slice().sort((a, b) => {
      const lotA = a.lot?.lotNumber ?? '';
      const lotB = b.lot?.lotNumber ?? '';
      if (lotA !== lotB) return lotA.localeCompare(lotB);
      return a.location.fullPath.localeCompare(b.location.fullPath);
    });
  }, [stockPagination.rows]);

  const quarantineQty = useMemo(() => {
    return stockRows
      .filter((r) => r.status === 'quarantined')
      .reduce((s, r) => s + Number(r.quantityOnHand || 0), 0);
  }, [stockRows]);

  const awaitingQty = useMemo(() => {
    return stockRows
      .filter((r) => r.status === 'awaiting_putaway')
      .reduce((s, r) => s + Number(r.quantityOnHand || 0), 0);
  }, [stockRows]);

  const lotSummary = useMemo(() => {
    const map = new Map<string, { lot: string; onHand: number; available: number }>();
    for (const r of stockRows) {
      const key = r.lot?.lotNumber ?? '—';
      const prev = map.get(key) ?? { lot: key, onHand: 0, available: 0 };
      prev.onHand += Number(r.quantityOnHand || 0);
      prev.available += r.status === 'available' ? Number(r.quantityAvailable || 0) : 0;
      map.set(key, prev);
    }
    return Array.from(map.values()).sort((a, b) => a.lot.localeCompare(b.lot));
  }, [stockRows]);

  const locationSummary = useMemo(() => {
    const map = new Map<string, { name: string; path: string; onHand: number; available: number }>();
    for (const r of stockRows) {
      const prev = map.get(r.locationId) ?? {
        name: r.location.name,
        path: r.location.fullPath,
        onHand: 0,
        available: 0,
      };
      prev.onHand += Number(r.quantityOnHand || 0);
      prev.available += r.status === 'available' ? Number(r.quantityAvailable || 0) : 0;
      map.set(r.locationId, prev);
    }
    return Array.from(map.values()).sort((a, b) => a.path.localeCompare(b.path));
  }, [stockRows]);

  const [chartPreset, setChartPreset] = useState('30');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const chartRange = useMemo(() => {
    if (chartPreset === 'custom' && customFrom && customTo) {
      return { from: customFrom, to: customTo };
    }
    return rangeFromPreset(chartPreset === 'custom' ? '30' : chartPreset);
  }, [chartPreset, customFrom, customTo]);

  const balanceHistory = useQuery({
    queryKey: [
      'inventory',
      'balance-history',
      productId,
      chartRange.from,
      chartRange.to,
    ],
    queryFn: () =>
      InventoryApi.balanceHistory({
        productId,
        from: chartRange.from,
        to: chartRange.to,
      }),
    enabled: !!productId && activeTab === 'stock-movement',
  });

  const movementInitial = useMemo<MovementDraft>(
    () => ({
      movementType: '',
      createdFrom: '',
      createdTo: '',
      referenceSearch: '',
      operatorSearch: '',
      lotNumber: '',
      locationId: '',
      warehouseId: '',
    }),
    [],
  );
  const {
    draftFilters: mvDraft,
    appliedFilters: mvApplied,
    setDraft: setMvDraft,
    applyFilters: applyMv,
    resetFilters: resetMv,
  } = useFilters(movementInitial);
  const [mvMoreOpen, setMvMoreOpen] = useState(false);

  // Design system v5: filters apply on change; typed values settle for a moment first.
  useEffect(() => {
    if (JSON.stringify(mvDraft) === JSON.stringify(mvApplied)) return;
    const id = window.setTimeout(() => applyMv(), 350);
    return () => window.clearTimeout(id);
  }, [mvDraft, mvApplied, applyMv]);

  const movementTypeOptions = [
    { value: '', label: t('All types', 'كل الأنواع') },
    { value: 'inbound', label: t('Inbound', 'وارد') },
    { value: 'outbound', label: t('Outbound', 'صادر') },
    { value: 'oms', label: t('OMS', 'طلب OMS') },
    { value: 'return', label: t('Return', 'مرتجع') },
    { value: 'adjustment', label: t('Adjustment', 'تعديل') },
  ];

  const mvWarehouseId = warehouses.idOf(mvApplied.warehouseId);
  const movementParams = useMemo(
    () => ({
      productId,
      warehouseId: mvWarehouseId || undefined,
      movementType: mvApplied.movementType || undefined,
      createdFrom: mvApplied.createdFrom.trim() || undefined,
      createdTo: mvApplied.createdTo.trim() || undefined,
      referenceSearch: mvApplied.referenceSearch.trim() || undefined,
      operatorSearch: mvApplied.operatorSearch.trim() || undefined,
      lotNumber: mvApplied.lotNumber.trim() || undefined,
      locationId: mvApplied.locationId.trim() || undefined,
    }),
    [productId, mvWarehouseId, mvApplied],
  );

  const movementPagination = useChunkedServerPagination<LedgerRow>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: movementParams,
    fetchChunk: (offset, limit) => InventoryApi.ledger({ ...movementParams, offset, limit }),
    rtQueryKeyPrefix: ['inventory', 'ledger', productId],
    chunkQueryKeyPrefix: 'inventory-product-ledger-chunk',
    enabled: !!productId && warehouses.ready && activeTab === 'stock-movement',
  });

  const locationColumns: DataColumn<StockRow>[] = [
    {
      key: 'location',
      label: t('Location', 'الموقع'),
      render: (r) => (
        <span className="ed-cell-stack">
          <b>{r.location.name}</b>
          <span className="ed-cell-sub ed-mono">{r.location.fullPath}</span>
        </span>
      ),
    },
    { key: 'warehouse', label: t('Warehouse', 'المستودع'), render: (r) => r.warehouse.name },
    { key: 'lot', label: t('Lot', 'الدفعة'), render: (r) => <span className="ed-mono">{r.lot?.lotNumber ?? '—'}</span> },
    { key: 'onhand', label: t('On hand', 'المتوفر'), align: 'right', render: (r) => <b>{fmtQty(r.quantityOnHand)}</b> },
    {
      key: 'available',
      label: t('Available', 'متاح'),
      align: 'right',
      render: (r) => fmtQty(r.status === 'available' ? r.quantityAvailable : '0'),
    },
    { key: 'status', label: t('Status', 'الحالة'), render: (r) => <StockStatusBadge status={r.status} isArabic={isArabic} /> },
  ];

  const lotColumns: DataColumn<(typeof lotSummary)[number]>[] = [
    { key: 'lot', label: t('Lot number', 'رقم الدفعة'), render: (r) => <span className="ed-mono">{r.lot}</span> },
    { key: 'onhand', label: t('On hand', 'المتوفر'), align: 'right', render: (r) => <b>{fmtQty(String(r.onHand))}</b> },
    { key: 'available', label: t('Available', 'متاح'), align: 'right', render: (r) => <b>{fmtQty(String(r.available))}</b> },
  ];

  const movementColumns: DataColumn<LedgerRow>[] = [
    {
      key: 'date',
      label: t('Date', 'التاريخ'),
      render: (r) => <span title={new Date(r.createdAt).toLocaleString()}>{relativeTime(r.createdAt, isArabic)}</span>,
    },
    {
      key: 'type',
      label: t('Movement type', 'نوع الحركة'),
      render: (r) => {
        const cat = ledgerMovementCategory(r.movementType, r.isOms);
        const tone: Tone =
          cat === 'outbound'
            ? 'danger'
            : cat === 'oms'
              ? 'info'
              : cat === 'adjustment'
                ? 'warning'
                : cat === 'inbound' || cat === 'return'
                  ? 'success'
                  : 'neutral';
        return <StatusPill tone={tone}>{ledgerMovementLabel(cat, isArabic)}</StatusPill>;
      },
    },
    {
      key: 'reference',
      label: t('Reference', 'المرجع'),
      render: (r) => <span className="ed-mono">{r.isOms ? 'OMS order' : r.referenceType.replace(/_/g, ' ')}</span>,
    },
    { key: 'qty', label: t('Quantity', 'الكمية'), align: 'right', render: (r) => <MovementQty row={r} /> },
    { key: 'user', label: t('User', 'المستخدم'), render: (r) => r.operator.fullName },
    {
      key: 'order',
      label: t('Order', 'الطلب'),
      render: (r) => <span className="ed-mono">{r.omsOrderNumber ?? `${r.referenceId.slice(0, 8)}…`}</span>,
    },
    { key: 'client', label: t('Client', 'العميل'), render: (r) => r.company.name },
  ];

  const totalOnHand = fmtQty(stockTotals.data?.quantityOnHand ?? '0');
  const totalReserved = fmtQty(stockTotals.data?.quantityReserved ?? '0');
  const totalAvailable = fmtQty(stockTotals.data?.quantityAvailable ?? '0');

  if (!productId) return null;
  if (product.isLoading || stockPagination.isInitialLoading) {
    return (
      <Page>
        <div className="ed-card ed-card-body" aria-busy="true">
          <div className="ed-stack">
            <span className="ed-skel" style={{ width: '40%' }} />
            <span className="ed-skel" style={{ width: '80%' }} />
            <span className="ed-skel" style={{ width: '60%' }} />
          </div>
        </div>
      </Page>
    );
  }
  if (product.isError || !product.data) {
    return (
      <Page>
        <Alert tone="danger" title={t('Product not found', 'المنتج غير موجود')}>
          {t('The requested product could not be loaded.', 'تعذّر تحميل المنتج المطلوب.')}
        </Alert>
      </Page>
    );
  }

  const p = product.data;

  const locationOptions = Array.from(new Map(stockRows.map((r) => [r.locationId, r.location])).values());
  const mvChips: FilterChip[] = [];
  if (mvApplied.movementType)
    mvChips.push({
      key: 'type',
      label: t('Movement type', 'نوع الحركة'),
      value: movementTypeOptions.find((o) => o.value === mvApplied.movementType)?.label ?? mvApplied.movementType,
      onRemove: () => setMvDraft({ movementType: '' }),
    });
  if (mvWarehouseId)
    mvChips.push({
      key: 'warehouse',
      label: t('Warehouse', 'المستودع'),
      value: warehouses.labelOf(mvWarehouseId),
      onRemove: () => setMvDraft({ warehouseId: '' }),
    });
  const mvTextChip = (key: keyof MovementDraft, label: string) => {
    const v = String(mvApplied[key] ?? '').trim();
    if (v) mvChips.push({ key, label, value: v, onRemove: () => setMvDraft({ [key]: '' } as Partial<MovementDraft>) });
  };
  mvTextChip('createdFrom', t('From date', 'من تاريخ'));
  mvTextChip('createdTo', t('To date', 'إلى تاريخ'));
  mvTextChip('referenceSearch', t('Order / reference', 'طلب / مرجع'));
  mvTextChip('operatorSearch', t('User', 'المستخدم'));
  mvTextChip('lotNumber', t('Lot', 'الدفعة'));
  if (mvApplied.locationId)
    mvChips.push({
      key: 'locationId',
      label: t('Location', 'الموقع'),
      value: locationOptions.find((l) => l.id === mvApplied.locationId)?.name ?? mvApplied.locationId,
      onRemove: () => setMvDraft({ locationId: '' }),
    });
  const mvMoreCount = ['createdFrom', 'createdTo', 'referenceSearch', 'operatorSearch', 'lotNumber', 'locationId'].filter(
    (k) => String(mvApplied[k as keyof MovementDraft] ?? '').trim(),
  ).length;

  const tableLabels = isArabic ? DATA_TABLE_LABELS_AR : DATA_TABLE_LABELS_EN;

  const mvFields = {
    createdFrom: (
      <Field label={t('From date', 'من تاريخ')} htmlFor="mv-from">
        <Input id="mv-from" type="date" value={mvDraft.createdFrom} onChange={(e) => setMvDraft({ createdFrom: e.target.value })} />
      </Field>
    ),
    createdTo: (
      <Field label={t('To date', 'إلى تاريخ')} htmlFor="mv-to">
        <Input id="mv-to" type="date" value={mvDraft.createdTo} onChange={(e) => setMvDraft({ createdTo: e.target.value })} />
      </Field>
    ),
    referenceSearch: (
      <Field label={t('Order / reference', 'طلب / مرجع')} htmlFor="mv-ref">
        <Input
          id="mv-ref"
          value={mvDraft.referenceSearch}
          onChange={(e) => setMvDraft({ referenceSearch: e.target.value })}
          placeholder={t('Order # or reference…', 'رقم الطلب أو المرجع…')}
        />
      </Field>
    ),
    operatorSearch: (
      <Field label={t('User', 'المستخدم')} htmlFor="mv-user">
        <Input id="mv-user" value={mvDraft.operatorSearch} onChange={(e) => setMvDraft({ operatorSearch: e.target.value })} />
      </Field>
    ),
    lotNumber: (
      <Field label={t('Lot', 'الدفعة')} htmlFor="mv-lot">
        <Input id="mv-lot" value={mvDraft.lotNumber} onChange={(e) => setMvDraft({ lotNumber: e.target.value })} />
      </Field>
    ),
    locationId: (
      <Field label={t('Location', 'الموقع')} htmlFor="mv-loc">
        <Select id="mv-loc" name="mvLocation" value={mvDraft.locationId} onChange={(e) => setMvDraft({ locationId: e.target.value })}>
          <option value="">{t('All locations', 'كل المواقع')}</option>
          {locationOptions.map((loc) => (
            <option key={loc.id} value={loc.id}>
              {loc.name}
            </option>
          ))}
        </Select>
      </Field>
    ),
  };

  const typeFilter = (
    <Select
      aria-label={t('Movement type', 'نوع الحركة')}
      name="mvTypeCompact"
      value={mvDraft.movementType}
      onChange={(e) => setMvDraft({ movementType: e.target.value as MovementDraft['movementType'] })}
    >
      {movementTypeOptions.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );

  const warehouseFilter = (
    <WarehouseFilterSelect
      label={t('Warehouse', 'المستودع')}
      options={warehouses.options}
      value={warehouses.idOf(mvDraft.warehouseId)}
      onChange={(id) => setMvDraft({ warehouseId: id })}
    />
  );

  return (
    <Page>
      <PageHead
        title={p.name}
        subtitle={`${p.sku}${p.company?.name ? ` · ${p.company.name}` : ''}`}
        actions={
          <Link to="/inventory/stock" className="ed-btn ed-btn-ghost">
            <Icon name="chevron-left" />
            {t('Back to inventory', 'العودة إلى المخزون')}
          </Link>
        }
      />

      <PillTabs
        label={t('Product sections', 'أقسام المنتج')}
        items={TABS.map((tab) => ({ value: tab.id, label: isArabic ? tab.ar : tab.en }))}
        value={activeTab}
        onChange={(v) => setTab(v as TabId)}
      />

      {activeTab === 'overview' ? (
        <section className="ed-card">
          <div className="ed-card-body">
            <dl className="ed-facts">
              <ProductDetailField label={t('Product', 'المنتج')} value={p.name} />
              <ProductDetailField label={t('SKU', 'رمز الصنف')} value={<span className="ed-mono">{p.sku}</span>} />
              <ProductDetailField label={t('Client', 'العميل')} value={p.company?.name ?? '—'} />
              <ProductDetailField
                label={t('Barcode', 'الباركود')}
                value={p.barcode ? <span className="ed-mono">{p.barcode}</span> : '—'}
              />
              <ProductDetailField label={t('Unit of measure', 'وحدة القياس')} value={uomLabel(p.uom)} />
              <ProductDetailField
                label={t('Available stock', 'المخزون المتاح')}
                value={<b className="ed-num" style={{ fontSize: 18 }}>{totalAvailable}</b>}
              />
            </dl>
            <div className="ed-btn-row" style={{ marginTop: 'var(--ed-space-5)' }}>
              <Button icon="list-checks" onClick={() => setTab('stock-movement')}>
                {t('View stock movement', 'عرض حركة المخزون')}
              </Button>
              <Button icon="boxes" onClick={() => setTab('inventory')}>
                {t('Inventory details', 'تفاصيل المخزون')}
              </Button>
            </div>
          </div>
        </section>
      ) : null}

      {activeTab === 'inventory' ? (
        <>
          <SummaryStrip
            label={t('Stock figures', 'أرقام المخزون')}
            items={[
              { key: 'available', label: t('Available', 'متاح'), value: totalAvailable, tone: 'green' },
              { key: 'reserved', label: t('Reserved', 'محجوز'), value: totalReserved },
              { key: 'onhand', label: t('On hand', 'المتوفر'), value: totalOnHand },
              { key: 'quarantine', label: t('Quarantine', 'الحجر'), value: fmtQty(String(quarantineQty)), tone: quarantineQty > 0 ? 'red' : undefined },
              { key: 'awaiting', label: t('Awaiting putaway', 'بانتظار التخزين'), value: fmtQty(String(awaitingQty)) },
            ]}
          />
          <div className="ed-detail-grid">
            <section className="ed-card">
              <div className="ed-card-head">
                <h3 className="ed-card-title">{t('Lot summary', 'ملخص الدفعات')}</h3>
              </div>
              <div className="ed-card-body">
                {lotSummary.length === 0 ? (
                  <p className="ed-card-sub">{t('No lots', 'لا توجد دفعات')}</p>
                ) : (
                  <ul className="ed-rows">
                    {lotSummary.slice(0, 8).map((l) => (
                      <li key={l.lot}>
                        <span className="ed-mono">{l.lot}</span>
                        <b className="ed-num">{fmtQty(String(l.available))}</b>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
            <section className="ed-card">
              <div className="ed-card-head">
                <h3 className="ed-card-title">{t('Location summary', 'ملخص المواقع')}</h3>
              </div>
              <div className="ed-card-body">
                {locationSummary.length === 0 ? (
                  <p className="ed-card-sub">{t('No locations', 'لا توجد مواقع')}</p>
                ) : (
                  <ul className="ed-rows">
                    {locationSummary.slice(0, 8).map((l) => (
                      <li key={l.path}>
                        <span title={l.path}>{l.name}</span>
                        <b className="ed-num">{fmtQty(String(l.available))}</b>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </div>
        </>
      ) : null}

      {activeTab === 'locations' ? (
        <DataTable
          toolbar={<span className="ed-toolbar-label">{t('Locations', 'المواقع')}</span>}
          columns={locationColumns}
          rows={stockRows}
          rowKey={(r) => r.id}
          loading={stockPagination.isInitialLoading}
          empty={<EmptyState icon="map-pin" title={t('No stock rows for this product.', 'لا توجد صفوف مخزون لهذا المنتج.')} />}
          pager={stockPagination.serverPagination}
          labels={tableLabels}
        />
      ) : null}

      {activeTab === 'lots' ? (
        <DataTable
          toolbar={<span className="ed-toolbar-label">{t('Lots', 'الدفعات')}</span>}
          columns={lotColumns}
          rows={lotSummary}
          rowKey={(r) => r.lot}
          empty={<EmptyState icon="layers" title={t('No lots for this product.', 'لا توجد دفعات لهذا المنتج.')} />}
          labels={tableLabels}
        />
      ) : null}

      {activeTab === 'stock-movement' ? (
        <>
          <section className="ed-card">
            <div className="ed-card-head">
              <h3 className="ed-card-title">{t('Stock over time', 'المخزون عبر الزمن')}</h3>
              <div className="ed-card-action">
                <Select
                  size="sm"
                  aria-label={t('Range', 'النطاق')}
                  name="chartPreset"
                  value={chartPreset}
                  onChange={(e) => setChartPreset(e.target.value)}
                >
                  <option value="7">{t('Last 7 days', 'آخر 7 أيام')}</option>
                  <option value="30">{t('Last 30 days', 'آخر 30 يوماً')}</option>
                  <option value="90">{t('Last 90 days', 'آخر 90 يوماً')}</option>
                  <option value="365">{t('Last year', 'آخر سنة')}</option>
                  <option value="custom">{t('Custom range', 'نطاق مخصص')}</option>
                </Select>
                {chartPreset === 'custom' ? (
                  <>
                    <Input size="sm" type="date" aria-label={t('From', 'من')} value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
                    <Input size="sm" type="date" aria-label={t('To', 'إلى')} value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
                  </>
                ) : null}
              </div>
            </div>
            <div className="ed-card-body">
              {balanceHistory.isLoading ? (
                <span className="ed-skel" style={{ width: '100%', height: 220 }} />
              ) : balanceHistory.isError ? (
                <Alert tone="danger" title={t('Could not load chart', 'تعذّر تحميل المخطط')} />
              ) : (
                <StockLevelChart points={balanceHistory.data?.points ?? []} />
              )}
            </div>
          </section>

          <FilterBar
            quick={
              <>
                {typeFilter}
                {warehouseFilter}
              </>
            }
            moreLabel={t('More filters', 'فلاتر أخرى')}
            moreCount={mvMoreCount}
            onMore={() => setMvMoreOpen(true)}
            chips={mvChips}
            chipEditors={{
              type: () => typeFilter,
              warehouse: () => warehouseFilter,
              createdFrom: () => mvFields.createdFrom,
              createdTo: () => mvFields.createdTo,
              referenceSearch: () => mvFields.referenceSearch,
              operatorSearch: () => mvFields.operatorSearch,
              lotNumber: () => mvFields.lotNumber,
              locationId: () => mvFields.locationId,
            }}
            resetLabel={t('Reset filters', 'إعادة تعيين الفلاتر')}
            onResetAll={resetMv}
            removeLabel={(l) => t(`Remove ${l} filter`, `إزالة فلتر ${l}`)}
          />

          <DataTable
            toolbar={<span className="ed-toolbar-label">{t('Stock Movement', 'حركة المخزون')}</span>}
            columns={movementColumns}
            rows={movementPagination.rows}
            rowKey={(r) => `${r.id}:${r.createdAt}`}
            loading={movementPagination.isInitialLoading}
            empty={<EmptyState icon="list-checks" title={t('No movements match the filters.', 'لا توجد حركات مطابقة للفلاتر.')} />}
            onRowClick={(r) => navigate(ledgerEntryDetailPath(r.id, r.createdAt, r.companyId))}
            pager={movementPagination.serverPagination}
            labels={tableLabels}
          />

          <Sheet
            open={mvMoreOpen}
            title={t('More filters', 'فلاتر أخرى')}
            onClose={() => setMvMoreOpen(false)}
            closeLabel={t('Close', 'إغلاق')}
            footer={
              <Button variant="primary" onClick={() => setMvMoreOpen(false)}>
                {t('Done', 'تم')}
              </Button>
            }
          >
            {mvFields.createdFrom}
            {mvFields.createdTo}
            {mvFields.referenceSearch}
            {mvFields.operatorSearch}
            {mvFields.lotNumber}
            {mvFields.locationId}
          </Sheet>
        </>
      ) : null}
    </Page>
  );
}
