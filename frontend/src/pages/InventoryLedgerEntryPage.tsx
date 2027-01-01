import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import {
  DATA_TABLE_LABELS_AR,
  DATA_TABLE_LABELS_EN,
  DataTable,
  EmptyState,
  Icon,
  Page,
  PageHead,
  StatusPill,
  type DataColumn,
  type Tone,
} from '@ds5';

import { AdjustmentsApi } from '../api/adjustments';
import { InboundApi } from '../api/inbound';
import { InventoryApi, type LedgerRow } from '../api/inventory';
import { OutboundApi } from '../api/outbound';
import { QK } from '../constants/query-keys';
import { useDefaultWarehouseId } from '../hooks/useDefaultWarehouse';
import {
  fmtSignedDelta,
  ledgerMovementCategory,
  ledgerMovementLabel,
  ledgerReferenceAdminPath,
  mergeLedgerLinesByLotAndLocation,
  type LedgerMovementCategory,
  type MergedLotLocationLine,
} from '../lib/ledger-display';

function movementTone(cat: LedgerMovementCategory): Tone {
  switch (cat) {
    case 'inbound':
    case 'return':
      return 'success';
    case 'outbound':
    case 'oms':
      return 'danger';
    default:
      return 'neutral';
  }
}

function LedgerDetailField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function ledgerReferenceIdLabel(
  referenceType: string,
  t: (en: string, ar: string) => string,
): string {
  switch (referenceType) {
    case 'inbound_order':
    case 'outbound_order':
      return t('Order #', 'رقم الطلب');
    case 'adjustment':
      return t('Adjustment ID', 'معرف التعديل');
    case 'return_order':
      return t('Return #', 'رقم المرتجع');
    default:
      return t('Reference ID', 'معرف المرجع');
  }
}

function LedgerMovementSummaryCard({
  headLine,
  referenceLabel,
  referenceTo,
  isArabic,
  t,
}: {
  headLine: LedgerRow;
  referenceLabel: string;
  referenceTo: string | null;
  isArabic: boolean;
  t: (en: string, ar: string) => string;
}) {
  const category = ledgerMovementCategory(headLine.movementType, headLine.isOms);
  const movementLabel = ledgerMovementLabel(category, isArabic);
  const returned = headLine.returnReference;
  const refIdValue =
    referenceTo != null ? (
      <Link to={referenceTo} className="ed-link ed-mono">
        {referenceLabel}
      </Link>
    ) : (
      <span className="ed-mono">{referenceLabel}</span>
    );

  return (
    <section className="ed-card">
      <div className="ed-card-head">
        <h2 className="ed-card-title">{t('Movement information', 'معلومات الحركة')}</h2>
        <div className="ed-card-action">
          <StatusPill tone={movementTone(category)}>{movementLabel}</StatusPill>
        </div>
      </div>
      <div className="ed-card-body">
        <dl className="ed-facts">
          <LedgerDetailField label={t('Movement type', 'نوع الحركة')} value={movementLabel} />
          <LedgerDetailField
            label={t('Product SKU', 'رمز الصنف')}
            value={<span className="ed-mono">{headLine.product.sku}</span>}
          />
          <LedgerDetailField label={ledgerReferenceIdLabel(headLine.referenceType, t)} value={refIdValue} />
          {returned?.omsOrderId && returned.omsOrderNumber ? (
            <LedgerDetailField
              label={t('Order #', 'رقم الطلب')}
              value={
                <Link to={`/orders/oms/${returned.omsOrderId}`} className="ed-link ed-mono">
                  {returned.omsOrderNumber}
                </Link>
              }
            />
          ) : null}
          <LedgerDetailField label={t('Product', 'المنتج')} value={headLine.product.name} />
          <LedgerDetailField label={t('Client', 'العميل')} value={headLine.company.name} />
          <LedgerDetailField label={t('When', 'الوقت')} value={new Date(headLine.createdAt).toLocaleString()} />
          <LedgerDetailField label={t('Operator', 'المشغّل')} value={headLine.operator.fullName} />
        </dl>
      </div>
    </section>
  );
}

export function InventoryLedgerEntryPage() {
  const { ledgerId: ledgerIdParam = '', createdAt: createdAtParam = '' } = useParams<{
    ledgerId: string;
    createdAt: string;
  }>();
  const [searchParams] = useSearchParams();
  const companyIdOverride = searchParams.get('companyId')?.trim() || undefined;
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);

  const ledgerId = useMemo(() => {
    try {
      return decodeURIComponent(ledgerIdParam);
    } catch {
      return ledgerIdParam;
    }
  }, [ledgerIdParam]);

  const createdAt = useMemo(() => {
    try {
      return decodeURIComponent(createdAtParam);
    } catch {
      return createdAtParam;
    }
  }, [createdAtParam]);

  const { warehouseId: wid } = useDefaultWarehouseId();

  const query = useQuery({
    queryKey: wid
      ? [...QK.ledgerEntry(wid, ledgerId, createdAt), companyIdOverride ?? 'default-company']
      : ['inventory', 'ledger', 'entry', 'pending'],
    queryFn: () =>
      InventoryApi.ledgerEntry({
        ledgerId,
        createdAt,
        warehouseId: wid || undefined,
        companyIdOverride,
      }),
    enabled: !!wid && !!ledgerId && !!createdAt,
  });

  const headLine = query.data?.lines?.[0];

  const referenceMeta = useQuery({
    queryKey: [
      'ledger-reference-meta',
      headLine?.referenceType,
      headLine?.referenceId,
      companyIdOverride,
    ],
    queryFn: async () => {
      if (!headLine?.referenceId) return { label: '—', to: null as string | null };
      const { referenceType, referenceId, omsOrderId, omsOrderNumber, returnReference } = headLine;
      const to = ledgerReferenceAdminPath(referenceType, referenceId, omsOrderId, returnReference);
      switch (referenceType) {
        case 'inbound_order': {
          const order = await InboundApi.get(referenceId);
          return { label: order.orderNumber || referenceId, to };
        }
        case 'outbound_order': {
          if (omsOrderNumber) {
            return { label: omsOrderNumber, to };
          }
          const order = await OutboundApi.get(referenceId);
          return { label: order.orderNumber || referenceId, to };
        }
        case 'adjustment': {
          const adj = await AdjustmentsApi.get(referenceId);
          return { label: adj.id, to };
        }
        case 'return_order':
          return { label: returnReference?.number || referenceId, to };
        default:
          return { label: referenceId, to };
      }
    },
    enabled: !!headLine?.referenceId,
    staleTime: 60_000,
  });

  const mergedRows = useMemo(() => {
    const lines = query.data?.lines ?? [];
    return mergeLedgerLinesByLotAndLocation(lines);
  }, [query.data?.lines]);

  const columns: DataColumn<MergedLotLocationLine>[] = [
    { key: 'lot', label: t('Lot', 'الدفعة'), render: (r) => <span className="ed-mono">{r.lotNumber}</span> },
    { key: 'location', label: t('Location', 'الموقع'), render: (r) => r.locationDescription },
    {
      key: 'qty',
      label: t('Quantity', 'الكمية'),
      align: 'right',
      render: (r) => (
        <span
          className="ed-num"
          data-tone={r.delta > 0 ? 'success' : r.delta < 0 ? 'danger' : undefined}
          style={{ fontWeight: 600, color: r.delta ? 'var(--ed-tone-fg)' : 'var(--ed-text)' }}
        >
          {fmtSignedDelta(r.delta)}
        </span>
      ),
    },
  ];

  if (!ledgerId || !createdAt) return null;

  return (
    <Page>
      <PageHead
        title={t('Stock movement', 'حركة المخزون')}
        actions={
          <Link to="/inventory/ledger" className="ed-btn ed-btn-ghost">
            <Icon name="chevron-left" />
            {t('Back to ledger', 'العودة إلى السجل')}
          </Link>
        }
      />
      {!wid ? <p className="ed-card-sub">Resolve warehouse configuration…</p> : null}

      {query.isError ? <p className="ed-text-danger">Could not load this movement.</p> : null}

      {headLine ? (
        <LedgerMovementSummaryCard
          headLine={headLine}
          referenceLabel={referenceMeta.data?.label ?? headLine.omsOrderNumber ?? headLine.returnReference?.number ?? headLine.referenceId}
          referenceTo={
            referenceMeta.data?.to ??
            ledgerReferenceAdminPath(headLine.referenceType, headLine.referenceId, headLine.omsOrderId, headLine.returnReference)
          }
          isArabic={isArabic}
          t={t}
        />
      ) : null}

      <DataTable
        toolbar={<span className="ed-toolbar-label">{t('Movement detail', 'تفاصيل الحركة')}</span>}
        columns={columns}
        rows={mergedRows}
        rowKey={(r) => r.key}
        loading={query.isLoading || !wid}
        empty={
          <EmptyState
            icon="list-checks"
            title={
              wid
                ? t('No lot/location lines for this movement.', 'لا توجد بنود دفعة/موقع لهذه الحركة.')
                : t('Warehouse not resolved yet.', 'لم يُحدد المستودع بعد.')
            }
          />
        }
        labels={isArabic ? DATA_TABLE_LABELS_AR : DATA_TABLE_LABELS_EN}
      />
    </Page>
  );
}
