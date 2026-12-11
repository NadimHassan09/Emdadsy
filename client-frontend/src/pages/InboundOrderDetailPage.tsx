import type { ReactElement } from 'react';
import { isAxiosError } from 'axios';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';

import { Alert, Card, Skeleton, StatusBadge } from '@ds';

import {
  clientInboundStatusLabel,
  mapClientInboundDisplayStatus,
} from '../lib/client-inbound-status';
import { isClientArabic } from '../lib/client-ui-language';
import { clientMediaSrc } from '../lib/client-media';
import { fetchClientInboundOrder } from '../services/clientInboundOrdersService';

function fmtQty(s: string): string {
  const n = Number(s);
  if (Number.isFinite(n)) return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
  return s;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString();
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function DetailRow({
  label,
  value,
  className,
  preWrap,
}: {
  label: string;
  value?: string | null;
  className?: string;
  preWrap?: boolean;
}): ReactElement {
  return (
    <div className={className}>
      <dt className="text-xs font-medium text-text-muted">{label}</dt>
      <dd className={`mt-0.5 text-sm text-text-strong ${preWrap ? 'whitespace-pre-wrap' : ''}`}>
        {value ?? '—'}
      </dd>
    </div>
  );
}

export function InboundOrderDetailPage(): ReactElement {
  const { id = '' } = useParams<{ id: string }>();
  const isArabic = isClientArabic();
  const t = (en: string, ar: string) => (isArabic ? ar : en);

  const { data, isLoading, error } = useQuery({
    queryKey: ['client', 'inbound-orders', id],
    queryFn: () => fetchClientInboundOrder(id),
    enabled: !!id,
  });

  const notFound = error && isAxiosError(error) && error.response?.status === 404;

  return (
    <div className="space-y-5 animate-enter">
      <Link
        to="/inbound-orders"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-text-muted transition-colors hover:text-text-strong"
      >
        <i className="fa-solid fa-arrow-left rtl:rotate-180 text-xs" aria-hidden="true" />
        {t('Back to inbound orders', 'العودة إلى طلبات الوارد')}
      </Link>

      {notFound ? (
        <Alert variant="error" title={t('Inbound order not found.', 'طلب الوارد غير موجود.')} />
      ) : error ? (
        <Alert variant="error" title={t('Could not load this order. Please try again.', 'تعذر تحميل هذا الطلب. حاول مرة أخرى.')} />
      ) : null}

      {isLoading ? (
        <div className="space-y-4">
          <Skeleton height={28} width="40%" />
          <Skeleton height={180} />
          <Skeleton height={220} />
        </div>
      ) : data ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-bold tracking-tight text-text-strong font-mono">
              {data.orderNumber || data.id.slice(0, 8)}
            </h1>
            <StatusBadge status={mapClientInboundDisplayStatus(data.status)}>
              {clientInboundStatusLabel(data.status, isArabic)}
            </StatusBadge>
          </div>

          {data.status === 'pending_approval' ? (
            <Alert
              variant="warning"
              title={t('This order is waiting for warehouse approval. Processing will begin after approval.', 'هذا الطلب بانتظار موافقة المستودع. تبدأ المعالجة بعد الموافقة.')}
            />
          ) : null}

          <Card padding="none">
            <Card.Header>
              <Card.Title>{t('Order details', 'تفاصيل الطلب')}</Card.Title>
            </Card.Header>
            <Card.Body>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
                <DetailRow label={t('Order #', 'رقم الطلب')} value={data.orderNumber} />
                <DetailRow
                  label={t('Number of SKUs', 'عدد رموز SKU')}
                  value={String(
                    new Set(data.lines.map((line) => line.product.sku || line.product.id)).size,
                  )}
                />
                <DetailRow label={t('Expected arrival', 'الوصول المتوقع')} value={formatDate(data.expectedArrivalDate)} />
                <DetailRow label={t('Created', 'تاريخ الإنشاء')} value={formatDateTime(data.createdAt)} />
                {data.clientReference ? (
                  <DetailRow label={t('Your reference', 'مرجعك')} value={data.clientReference} />
                ) : null}
                {data.confirmedAt ? (
                  <DetailRow label={t('Confirmed', 'تاريخ التأكيد')} value={formatDateTime(data.confirmedAt)} />
                ) : null}
                {data.completedAt ? (
                  <DetailRow label={t('Completed', 'تاريخ الإكمال')} value={formatDateTime(data.completedAt)} />
                ) : null}
                <DetailRow
                  label={t('Notes', 'ملاحظات')}
                  value={data.notes?.trim() || '—'}
                  className="sm:col-span-2"
                  preWrap
                />
              </dl>
            </Card.Body>
          </Card>

          <Card padding="none" className="overflow-hidden">
            <Card.Header>
              <Card.Title>{t('Line items', 'بنود الطلب')}</Card.Title>
              <span className="text-xs font-medium text-text-muted">
                {data.lines.length} {data.lines.length === 1 ? t('item', 'عنصر') : t('items', 'عناصر')}
              </span>
            </Card.Header>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface-card-muted text-xs text-text-muted font-medium">
                  <tr>
                    <th className="px-4 py-2.5 text-start">#</th>
                    <th className="px-4 py-2.5 text-start">{t('Image', 'الصورة')}</th>
                    <th className="px-4 py-2.5 text-start">{t('Product', 'المنتج')}</th>
                    <th className="px-4 py-2.5 text-start">SKU</th>
                    <th className="px-4 py-2.5 text-end">{t('Expected', 'المتوقع')}</th>
                    <th className="px-4 py-2.5 text-end">{t('Received', 'المستلم')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {data.lines.map((line) => {
                    const imageSrc = clientMediaSrc(
                      line.product.imageUrl ??
                        (line.product.imagePath
                          ? `/media/${line.product.imagePath.replace(/^\/+/, '')}`
                          : null),
                    );
                    return (
                      <tr key={line.id}>
                        <td className="px-4 py-2.5 text-text-muted">{line.lineNumber}</td>
                        <td className="px-4 py-2.5">
                          {imageSrc ? (
                            <img
                              src={imageSrc}
                              alt=""
                              className="h-10 w-10 rounded-lg border border-border object-cover"
                            />
                          ) : (
                            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-border-subtle bg-surface-sunken text-text-faint">
                              <i className="fa-solid fa-box text-xs" aria-hidden="true" />
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-text-strong">
                          {line.product.name}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-text-muted">
                          {line.product.sku}
                        </td>
                        <td className="px-4 py-2.5 text-end text-text-body">
                          {fmtQty(line.expectedQuantity)}
                        </td>
                        <td className="px-4 py-2.5 text-end font-semibold text-text-strong">
                          {fmtQty(line.receivedQuantity)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}
    </div>
  );
}

export default InboundOrderDetailPage;
