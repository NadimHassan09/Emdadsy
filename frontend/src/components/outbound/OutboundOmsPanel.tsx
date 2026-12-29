import { statusLabel } from '../../../../shared/design-system-next/lib/statusMeta';
import { currencyMark, formCurrency } from '../../../../shared/lib/order-form-currency';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactElement, type ReactNode } from 'react';

import { Button, PillTabs, StatusPill } from '@ds5';
import { timelineActorLabel } from '../../lib/timeline-actor';
import type { OmsOrderDetail, OmsOrderEvent, OmsStockReservation } from '../../api/oms';
import { OmsApi } from '../../api/oms';
import { QK } from '../../constants/query-keys';
import { useToast } from '../ToastProvider';
import { useAuth } from '../../auth/AuthContext';
import { canSeeMoney } from '../../lib/rbac';
import { shippingFeeText } from '../../lib/order-money-cell';
import { tr, isArabicUi } from '../../lib/ui-text';

type TabId = 'order' | 'customer' | 'financial' | 'shipment' | 'allocation' | 'timeline';

const TABS: { id: TabId; label: string }[] = [
  { id: 'order', get label() {
    return tr('Order info', 'معلومات الطلب');
  } },
  { id: 'customer', get label() {
    return tr('Customer', 'العميل');
  } },
  { id: 'financial', get label() {
    return tr('Financial', 'المالية');
  } },
  { id: 'shipment', get label() {
    return tr('Shipment', 'الشحنة');
  } },
  { id: 'allocation', get label() {
    return tr('Allocation', 'التخصيص');
  } },
  { id: 'timeline', get label() {
    return tr('Timeline', 'المخطط الزمني');
  } },
];

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function CodBadge({ order }: { order: OmsOrderDetail }) {
  if (order.paymentMethod !== 'COD') return null;
  const status = order.codStatus ?? 'pending';
  const tones = { pending: 'warning', collected: 'success', remitted: 'info', settled: 'success' } as const;
  return <StatusPill tone={tones[status as keyof typeof tones] ?? 'neutral'}>{tr('COD ', 'الدفع عند الاستلام ')}{status}</StatusPill>;
}

export function OutboundOmsPanel({
  orderId,
  order,
  onRefresh,
}: {
  orderId: string;
  order: OmsOrderDetail;
  onRefresh: () => void;
}): ReactElement {
  const [tab, setTab] = useState<TabId>('order');
  const { user } = useAuth();
  // M1-06 (D-136 d): no Financial tab and no COD badge for the roles whose API carries no money.
  const showMoney = canSeeMoney(user?.role);
  const toast = useToast();
  const qc = useQueryClient();

  const mut = useMutation({
    mutationFn: async (action: string) => {
      switch (action) {
        case 'allocate':
          return OmsApi.allocate(orderId);
        case 'release':
          return OmsApi.releaseAllocation(orderId);
        case 'out':
          return OmsApi.outForDelivery(orderId);
        case 'delivered':
          return OmsApi.delivered(orderId);
        case 'returned':
          return OmsApi.returned(orderId);
        case 'collect':
          return OmsApi.collectCod(orderId);
        case 'settle':
          return OmsApi.settleCod(orderId);
        default:
          throw new Error(tr('Unknown action', 'إجراء غير معروف'));
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...QK.outboundOrders, orderId] });
      onRefresh();
      toast.success(tr('Order updated.', 'تم تحديث الطلب.'));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <section className="ed-card">
      <div className="ed-card-head">
        <h2 className="ed-card-title">OMS</h2>
        <div className="ed-card-action">
        {showMoney ? <CodBadge order={order} /> : null}
        {order.allocationStatus && order.allocationStatus !== 'none' ? (
          <StatusPill tone="violet">{tr('Allocation: ', 'التخصيص: ')}{isArabicUi() ? statusLabel(order.allocationStatus, true) : order.allocationStatus}</StatusPill>
        ) : null}
        <StatusPill tone="neutral">{tr('Delivery: ', 'التسليم: ')}{order.status}</StatusPill>
        </div>
      </div>

      <div className="ed-card-body ed-stack">
      <PillTabs
        label={tr('OMS sections', 'أقسام OMS')}
        mode="tabs"
        value={tab}
        onChange={(v) => setTab(v as TabId)}
        items={TABS.filter((t) => showMoney || t.id !== 'financial').map((t) => ({ value: t.id, label: t.label }))}
      />

      {tab === 'order' && (
        <dl className="ed-facts">
          <Field label={tr('Client reference', 'مرجع العميل')} value={order.clientReference ?? '—'} />
          <Field label={tr('Payment', 'الدفع')} value={order.paymentMethod ?? '—'} />
          <Field label={tr('Currency', 'العملة')} value={order.currency ? currencyMark(formCurrency(order.currency), isArabicUi()) : '—'} />
          <Field label={tr('Notes', 'ملاحظات')} value={order.notes ? <span style={{ whiteSpace: 'pre-wrap' }}>{order.notes}</span> : '—'} />
        </dl>
      )}

      {tab === 'customer' && (
        <dl className="ed-facts">
          <Field label={tr('Recipient', 'المستلم')} value={order.recipientName ?? '—'} />
          <Field label={tr('Phone', 'الهاتف')} value={order.recipientPhone ?? '—'} />
          <Field label={tr('Governorate', 'المحافظة')} value={order.city ?? '—'} />
          <Field label={tr('City / Region', 'المدينة / المنطقة')} value={order.district ?? '—'} />
          <Field label={tr('Town / Neighborhood', 'البلدة / الحي')} value={order.addressLine1 ?? '—'} />
          <Field
            label={tr('Detailed Address', 'العنوان التفصيلي')}
            value={order.addressLine2 || order.destinationAddress || '—'}
          />
          <Field
            label={tr('Instructions', 'التعليمات')}
            value={
              order.deliveryInstructions ? (
                <span style={{ whiteSpace: 'pre-wrap' }}>{order.deliveryInstructions}</span>
              ) : (
                '—'
              )
            }
          />
        </dl>
      )}

      {showMoney && tab === 'financial' && (
        <div className="ed-stack">
          <dl className="ed-facts">
            <Field label={tr('Subtotal', 'المجموع الفرعي')} value={order.subtotal ?? '—'} />
            <Field label={tr('Shipping', 'الشحن')} value={order.currency === 'SYP_NEW' ? shippingFeeText(order, isArabicUi()) : (order.shippingFee ?? '—')} />
            <Field label={tr('COD amount', 'مبلغ الدفع عند الاستلام')} value={order.codAmount ?? '—'} />
            <Field label={tr('COD status', 'حالة الدفع عند الاستلام')} value={(isArabicUi() && order.codStatus ? statusLabel(order.codStatus, true) : order.codStatus) ?? '—'} />
          </dl>
          <div className="ed-row">
            {order.paymentMethod === 'COD' && order.codStatus !== 'collected' && order.codStatus !== 'settled' ? (
              <Button size="sm" tone="success" icon="banknote" disabled={mut.isPending} onClick={() => mut.mutate('collect')}>{tr('Mark COD collected', 'تعليم الدفع عند الاستلام كمحصَّل')}</Button>
            ) : null}
            {order.paymentMethod === 'COD' && order.codStatus === 'collected' ? (
              <Button size="sm" tone="success" icon="check-check" disabled={mut.isPending} onClick={() => mut.mutate('settle')}>{tr('Settle COD', 'تسوية الدفع عند الاستلام')}</Button>
            ) : null}
          </div>
        </div>
      )}

      {tab === 'shipment' && (
        <dl className="ed-facts">
          <Field label={tr('Carrier', 'الناقل')} value={order.carrier ?? '—'} />
          <Field label={tr('Tracking', 'التتبع')} value={order.trackingNumber ?? '—'} />
          <Field label={tr('Required ship', 'تاريخ الشحن المطلوب')} value={new Date(order.requiredShipDate).toLocaleDateString()} />
          <Field label={tr('Out for delivery', 'خرج للتسليم')} value={order.outForDeliveryAt ? new Date(order.outForDeliveryAt).toLocaleString() : '—'} />
          <Field label={tr('Delivered', 'تم التسليم')} value={order.deliveredAt ? new Date(order.deliveredAt).toLocaleString() : '—'} />
        </dl>
      )}

      {tab === 'allocation' && (
        <div className="ed-stack">
          <dl className="ed-facts">
            <Field label={tr('Allocation status', 'حالة التخصيص')} value={isArabicUi() ? (order.allocationStatus && order.allocationStatus !== 'none' ? statusLabel(order.allocationStatus, true) : 'لا يوجد') : order.allocationStatus ?? 'none'} />
            <Field
              label={tr('Reserved rows', 'الصفوف المحجوزة')}
              value={order.reservations?.length ? String(order.reservations.length) : '0'}
            />
          </dl>
          <div className="ed-row">
            <Button size="sm" tone="info" icon="boxes" disabled={mut.isPending} onClick={() => mut.mutate('allocate')}>{tr('Allocate', 'تخصيص')}</Button>
            <Button size="sm" variant="danger" icon="ban" disabled={mut.isPending} onClick={() => mut.mutate('release')}>{tr('Release allocation', 'إلغاء التخصيص')}</Button>
          </div>
          {order.reservations?.length ? (
            <ul className="ed-rows">
              {order.reservations.map((r: OmsStockReservation) => (
                <li key={r.id} className="ed-mono">
                  {r.productId.slice(0, 8)}{tr('… · qty ', '… · الكمية ')}{r.quantity} · {r.status}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}

      {tab === 'timeline' && (
        <ul className="ed-rows">
          {(order.timeline ?? []).length === 0 ? (
            <li className="ed-help">{tr('No events yet.', 'لا توجد أحداث بعد.')}</li>
          ) : (
            order.timeline!.map((ev: OmsOrderEvent) => (
              <li key={ev.id}>
                <span className="ed-cell-stack">
                  <span className="ed-cell-main">{ev.eventType}</span>
                  <span className="ed-cell-sub">
                    {new Date(ev.createdAt).toLocaleString()}
                    {timelineActorLabel(ev) ? ` · ${timelineActorLabel(ev)}` : ''}
                  </span>
                </span>
              </li>
            ))
          )}
        </ul>
      )}

      <div className="ed-row">
        <Button size="sm" tone="success" icon="circle-check" disabled={mut.isPending} onClick={() => mut.mutate('delivered')}>{tr('Mark delivered', 'تعليم كمُسلَّم')}</Button>
      </div>
      </div>
    </section>
  );
}
