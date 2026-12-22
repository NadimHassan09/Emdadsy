import { type ReactElement } from 'react';
import { useQuery } from '@tanstack/react-query';

import {
  fetchClientOmsShippingMovement,
  type ClientOmsOrderDetail,
  type ClientShipmentMovementEvent,
} from '../services/clientOmsOrdersService';
import { Alert, EmptyState } from '@ds';
import { clientVisibleMovementNotes } from '../lib/client-oms-failed-attempt';
import { clientMovementTitle, isLabelOnlyMovement } from '../lib/client-movement-label';
import { isClientArabic } from '../lib/client-ui-language';
import {
  MovementCard,
  MovementRefreshButton,
  MovementSectionHeader,
  latestMovementIndex,
  movementHeadline,
} from '../../../shared/design-system-next/lib/movement-card';

type Props = {
  order: ClientOmsOrderDetail;
};

/**
 * Shipment movement for clients. D-145 (owner 2026-12-18): the same section and cards as the admin
 * (shared component), with the date and time of every step, the delivery city on "reached the delivery
 * city", the reason of a failed contact or delivery in EMDAD's own words (D-154), and a comment staff chose to
 * share. Never a carrier name, a staff name, a raw carrier text or
 * location, or an admin-only chip.
 */
export function ClientShipmentMovementPanel({ order }: Props): ReactElement {
  const isArabic = isClientArabic();

  const live = useQuery({
    queryKey: ['client-oms-shipping-movement', order.id],
    queryFn: () => fetchClientOmsShippingMovement(order.id),
    staleTime: 60 * 1000,
    retry: 1,
  });
  const { isError, refetch, isFetching } = live;
  // D-156: the live check takes a second or more, so the steps already saved are shown first.
  const saved = useQuery({
    queryKey: ['client-oms-shipping-movement', order.id, 'saved'],
    queryFn: () => fetchClientOmsShippingMovement(order.id, { savedOnly: true }),
    enabled: !live.data,
    staleTime: 60 * 1000,
    retry: false,
  });
  const data = live.data ?? (saved.data?.events?.length ? saved.data : undefined);
  const isLoading = live.isLoading && !data;

  const events = data?.events || [];
  const latestIndex = latestMovementIndex(events);
  const hasError = Boolean(data?.error);
  // M1-01b (D-127): the headline is the latest EMDAD label in the portal language, never carrier wording.
  const statusLabel =
    events.length > 0 && isLabelOnlyMovement(events[0]) ? clientMovementTitle(events[0], isArabic) : data?.statusLabel;
  const historical = data?.shipmentState === 'cancelled' || data?.shipmentState === 'superseded';
  const cancellationUnconfirmed =
    Boolean(data?.cancellationUnconfirmed) || data?.lookupState === 'not_found';

  return (
    <section
      aria-label={isArabic ? 'حركة الشحنة' : 'Shipment Movement'}
      className="overflow-hidden rounded-xl border border-border-subtle bg-surface-card shadow-sm"
    >
      <MovementSectionHeader
        isArabic={isArabic}
        actions={<MovementRefreshButton isArabic={isArabic} busy={isFetching} onClick={() => void refetch()} />}
      />

      <div className="space-y-4 p-4 sm:p-5">
        {statusLabel ? (
          <p className="text-sm font-medium text-text-strong">{statusLabel}</p>
        ) : null}

        {isLoading ? (
          <p className="text-sm text-text-muted">
            {isArabic ? 'جاري تحميل حركة الشحنة…' : 'Loading shipment movement…'}
          </p>
        ) : null}

        {historical ? (
          <p className="text-sm text-text-muted">
            {data?.shipmentState === 'superseded'
              ? isArabic
                ? 'هذه الشحنة استُبدلت ولم تعد الشحنة النشطة.'
                : 'This shipment was replaced and is no longer the active assignment.'
              : isArabic
                ? 'هذه الشحنة لم تعد نشطة. رقم التتبع محفوظ للمراجعة.'
                : 'This shipment is no longer active. The tracking number is kept for audit.'}
          </p>
        ) : null}

        {!historical && cancellationUnconfirmed ? (
          <Alert
            variant="warning"
            title={
              isArabic
                ? 'لم تُرجَع هذه الشحنة بعد. الإلغاء غير مؤكد، وما زالت مرتبطة بهذا الطلب.'
                : 'This shipment has not come back yet. Cancellation is not confirmed, and it stays linked to this order.'
            }
          >
            <Alert.Action variant="warning" onClick={() => void refetch()}>
              {isArabic ? 'إعادة المحاولة' : 'Try again'}
            </Alert.Action>
          </Alert>
        ) : null}

        {!historical && !cancellationUnconfirmed && (isError || hasError) ? (
          <Alert
            variant="error"
            title={
              isArabic
                ? 'تعذر جلب حركة الشحنة حالياً.'
                : 'Unable to fetch shipment movement at this moment.'
            }
          />
        ) : null}

        {!isLoading &&
        !historical &&
        !cancellationUnconfirmed &&
        !hasError &&
        events.length === 0 ? (
          <EmptyState
            size="sm"
            title={isArabic ? 'لا توجد بيانات لحركة الشحنة حالياً.' : 'No shipment movement data available currently.'}
          />
        ) : null}

        {events.length > 0 ? (
          <div className="space-y-3">
            {events.map((event: ClientShipmentMovementEvent, idx: number) => {
              const labelOnly = isLabelOnlyMovement(event);
              // D-145: a labelled entry shows the delivery city only (never a carrier location);
              // an old-shape entry keeps its scrubbed location as before.
              const city = labelOnly ? event.deliveryCity : null;
              const note = clientVisibleMovementNotes(event);
              const comment = labelOnly ? event.comment?.trim() || null : null;
              const reason = labelOnly ? (isArabic ? event.reasonAr : event.reasonEn)?.trim() || null : null;
              return (
                <MovementCard
                  key={`${event.timestamp}-${idx}`}
                  testIdPrefix="client-movement"
                  timestamp={event.timestamp}
                  isArabic={isArabic}
                  styleKey={event.styleKey}
                  color={event.color}
                  title={movementHeadline(clientMovementTitle(event, isArabic), city)}
                  // Same as the admin: a replaced or cancelled shipment has no "Latest" card.
                  latest={!historical && idx === latestIndex}
                  location={city || (!labelOnly ? event.location : null)}
                >
                  {reason ? (
                    <p className="text-xs leading-relaxed opacity-85" data-testid="client-movement-reason">
                      {reason}
                    </p>
                  ) : null}
                  {comment ? (
                    <p className="whitespace-pre-wrap text-xs leading-relaxed" data-testid="client-movement-comment">
                      {comment}
                    </p>
                  ) : null}
                  {note ? <p className="whitespace-pre-wrap text-xs opacity-85 leading-relaxed">{note}</p> : null}
                </MovementCard>
              );
            })}
          </div>
        ) : null}
      </div>
    </section>
  );
}
