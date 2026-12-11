import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';

import { DataTable, EmptyState, Icon, Page, PageHead, StatusPill, type DataColumn, type Tone } from '@ds5';

import { InventoryApi, LedgerRow } from '../api/inventory';
import { QK } from '../constants/query-keys';
import { useDefaultWarehouseId } from '../hooks/useDefaultWarehouse';
import {
  fmtSignedDelta,
  ledgerMovementCategory,
  ledgerMovementLabel,
  ledgerSignedChange,
} from '../lib/ledger-display';
import { isArabicUi, tr } from '../lib/ui-text';

function locationCell(row: LedgerRow): string {
  if (row.locationLabel) return row.locationLabel;
  const parts: string[] = [];
  if (row.fromLocationId) parts.push(tr(`from ${row.fromLocationId.slice(0, 8)}…`, `من ${row.fromLocationId.slice(0, 8)}…`));
  if (row.toLocationId) parts.push(tr(`to ${row.toLocationId.slice(0, 8)}…`, `إلى ${row.toLocationId.slice(0, 8)}…`));
  if (row.locationId) parts.push(row.locationId.slice(0, 8) + '…');
  return parts.length ? parts.join(' · ') : '—';
}

export function InventoryLedgerReferencePage() {
  const { referenceType: refTypeParam = '', referenceId: refIdParam = '' } = useParams<{
    referenceType: string;
    referenceId: string;
  }>();

  const referenceType = useMemo(() => {
    try {
      return decodeURIComponent(refTypeParam);
    } catch {
      return refTypeParam;
    }
  }, [refTypeParam]);

  const referenceId = useMemo(() => {
    try {
      return decodeURIComponent(refIdParam);
    } catch {
      return refIdParam;
    }
  }, [refIdParam]);

  const { warehouseId: wid } = useDefaultWarehouseId();

  const ledger = useQuery({
    queryKey: wid ? QK.ledgerDetail(wid, referenceType, referenceId) : ['inventory', 'ledger', 'detail', 'pending'],
    queryFn: () =>
      InventoryApi.ledger({
        warehouseId: wid!,
        referenceType,
        referenceId,
        limit: 500,
      }),
    enabled: !!wid && !!referenceType && !!referenceId,
  });

  const rows = useMemo(() => {
    const items = ledger.data?.items ?? [];
    const narrowed = items.filter(
      (r) => r.referenceType === referenceType && r.referenceId === referenceId,
    );
    return narrowed.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }, [ledger.data?.items, referenceType, referenceId]);

  const columns: DataColumn<LedgerRow>[] = [
    {
      key: 'product',
      label: tr('Product', 'المنتج'),
      render: (r) => (
        <span className="ed-cell-stack">
          <b>{r.product.name}</b>
          <span className="ed-cell-sub ed-mono">{r.product.sku}</span>
        </span>
      ),
    },
    { key: 'client', label: tr('Client', 'العميل'), render: (r) => r.company.name },
    {
      key: 'movement',
      label: tr('Movement', 'الحركة'),
      render: (r) => {
        const cat = ledgerMovementCategory(r.movementType);
        const tone: Tone = cat === 'inbound' ? 'success' : cat === 'outbound' ? 'danger' : 'neutral';
        return <StatusPill tone={tone}>{ledgerMovementLabel(cat, isArabicUi())}</StatusPill>;
      },
    },
    { key: 'location', label: tr('Location', 'الموقع'), render: (r) => locationCell(r) },
    { key: 'lot', label: tr('Lot', 'الدفعة'), render: (r) => <span className="ed-mono">{r.lot?.lotNumber ?? '—'}</span> },
    {
      key: 'qty',
      label: tr('Quantity', 'الكمية'),
      align: 'right',
      render: (r) => {
        const delta = ledgerSignedChange(r);
        return (
          <span
            className="ed-num"
            data-tone={delta > 0 ? 'success' : delta < 0 ? 'danger' : undefined}
            style={{ fontWeight: 600, color: delta ? 'var(--ed-tone-fg)' : 'var(--ed-text)' }}
          >
            {fmtSignedDelta(delta)}
          </span>
        );
      },
    },
    { key: 'when', label: tr('When', 'الوقت'), render: (r) => new Date(r.createdAt).toLocaleString() },
    { key: 'operator', label: tr('Operator', 'المشغّل'), render: (r) => r.operator.fullName },
  ];

  if (!referenceType || !referenceId) return null;

  return (
    <Page>
      <PageHead
        title={tr('Ledger movement detail', 'تفاصيل حركة السجل')}
        subtitle={`${referenceType} · ${referenceId}${ledger.data?.total != null ? tr(` · ${rows.length} line(s)`, ` · ${rows.length} سطر`) : ''}`}
        actions={
          <Link to="/inventory/ledger" className="ed-btn ed-btn-ghost">
            <Icon name="chevron-left" />
            {tr('Back to ledger', 'العودة إلى السجل')}
          </Link>
        }
      />
      {!wid ? <p className="ed-card-sub">{tr('Resolve warehouse configuration…', 'جارٍ تحديد إعدادات المستودع…')}</p> : null}

      {ledger.isError ? <p className="ed-text-danger">{tr('Could not load ledger lines for this reference.', 'تعذر تحميل أسطر السجل لهذا المرجع.')}</p> : null}

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={ledger.isLoading || !wid}
        empty={
          <EmptyState
            icon="scroll-text"
            title={wid ? tr('No ledger lines for this reference in the current warehouse.', 'لا توجد أسطر لهذا المرجع في المستودع الحالي.') : tr('Warehouse not resolved yet.', 'لم يُحدَّد المستودع بعد.')}
          />
        }
      />

      {rows.length > 0 && ledger.data && rows.length < ledger.data.total ? (
        <p className="ed-cell-sub">
          {tr('Showing first', 'عرض أول')} {rows.length} {tr('of', 'من')} {ledger.data.total} {tr('line(s). Increase limit if the API allows.', 'سطر. زِد الحد إن سمحت الواجهة البرمجية.')}
        </p>
      ) : null}
    </Page>
  );
}
