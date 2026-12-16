import { type ReactElement } from 'react';
import { useQuery } from '@tanstack/react-query';

import {
  fetchClientOmsShippingMovement,
  type ClientOmsOrderDetail,
  type ClientShipmentMovementEvent,
} from '../services/clientOmsOrdersService';
import { Alert, Button, Card, EmptyState, cn, statusMeta } from '@ds';
import { clientVisibleMovementNotes } from '../lib/client-oms-failed-attempt';
import { clientMovementTitle, isLabelOnlyMovement } from '../lib/client-movement-label';
import { isClientArabic } from '../lib/client-ui-language';
import { MOVEMENT_TONE_CLASSES, movementStyle } from '../../../shared/design-system-next/lib/movement-style';

function formatEventDateTime(isoString: string, isArabic: boolean): { date: string; time: string } {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return { date: '—', time: '—' };
    const date = d.toLocaleDateString(isArabic ? 'ar-SY' : 'en-GB', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const time = d.toLocaleTimeString(isArabic ? 'ar-SY' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    return { date, time };
  } catch {
    return { date: '—', time: '—' };
  }
}

/** Entry colour -> the shared status tones (same tokens the status badges use). */
const TONE_KEY: Record<string, string> = {
  success: 'success',
  info: 'confirmed',
  error: 'cancelled',
  warning: 'pending',
};

function getCardClasses(color?: string): { card: string; dot: string } {
  const meta = statusMeta[TONE_KEY[color ?? ''] ?? 'draft'] ?? statusMeta.draft;
  return {
    card: `${meta.bg} ${meta.border} ${meta.text}`,
    dot: meta.dot,
  };
}

type Props = {
  order: ClientOmsOrderDetail;
};

/**
 * Full carrier shipment movement history for clients.
 * Does NOT show shipping company / provider name.
 */
export function ClientShipmentMovementPanel({ order }: Props): ReactElement {
  const isArabic = isClientArabic();

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['client-oms-shipping-movement', order.id],
    queryFn: () => fetchClientOmsShippingMovement(order.id),
    staleTime: 60 * 1000,
    retry: 1,
  });

  const events = data?.events || [];
  const errorMessage = data?.error;
  const infoMessage = data?.message;
  // M1-01b (D-127): the headline is the latest EMDAD label in the portal language, never carrier wording.
  const statusLabel =
    events.length > 0 && isLabelOnlyMovement(events[0]) ? clientMovementTitle(events[0], isArabic) : data?.statusLabel;
  const historical = data?.shipmentState === 'cancelled' || data?.shipmentState === 'superseded';
  const cancellationUnconfirmed =
    Boolean(data?.cancellationUnconfirmed) || data?.lookupState === 'not_found';

  return (
    <Card padding="none">
      <Card.Header className="items-center">
        <Card.Title>{isArabic ? 'حركة الشحنة' : 'Shipment movement'}</Card.Title>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void refetch()}
          disabled={isFetching}
          title={isArabic ? 'تحديث حركة الشحنة' : 'Refresh shipment movement'}
          startIcon={<i className={cn('fa-solid fa-rotate text-xs', isFetching && 'fa-spin')} aria-hidden="true" />}
        >
          {isArabic ? 'تحديث' : 'Refresh'}
        </Button>
      </Card.Header>

      <Card.Body className="space-y-4 px-4 py-4 sm:px-5">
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

        {!historical && !cancellationUnconfirmed && (isError || errorMessage) ? (
          <Alert
            variant="error"
            title={
              errorMessage ||
              (isArabic
                ? 'تعذر جلب حركة الشحنة حالياً.'
                : 'Unable to fetch shipment movement at this moment.')
            }
          />
        ) : null}

        {!isLoading &&
        !historical &&
        !cancellationUnconfirmed &&
        !errorMessage &&
        events.length === 0 ? (
          <EmptyState
            size="sm"
            title={
              infoMessage ||
              (isArabic ? 'لا توجد بيانات لحركة الشحنة حالياً.' : 'No shipment movement data available currently.')
            }
          />
        ) : null}

        {events.length > 0 ? (
          <ol className="relative m-0 list-none space-y-3 border-s border-border-subtle p-0 ps-4">
            {events.map((event: ClientShipmentMovementEvent, idx: number) => {
              // Owner 2026-12-16: the same colour and icon as the admin card of the same step.
              const look = movementStyle(event.styleKey);
              const tone = MOVEMENT_TONE_CLASSES[look.tone];
              const tones = event.styleKey ? { card: tone.card, dot: tone.dot } : getCardClasses(event.color);
              const { date, time } = formatEventDateTime(event.timestamp, isArabic);
              return (
                <li key={`${event.timestamp}-${idx}`} className="relative">
                  <span
                    className={cn('absolute -start-5 top-3 h-2.5 w-2.5 rounded-full ring-4 ring-surface-card', tones.dot)}
                    aria-hidden="true"
                  />
                  <div className={cn('rounded-lg border px-3 py-2.5', tones.card)}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs', tone.icon)}
                          data-testid="client-movement-icon"
                          aria-hidden="true"
                        >
                          <i className={cn('fa-solid', look.icon)} />
                        </span>
                        <span className="text-sm font-semibold" data-testid="client-movement-label">
                          {clientMovementTitle(event, isArabic)}
                        </span>
                      </div>
                      <span className="text-xs tabular-nums text-text-muted">
                        {date} · {time}
                      </span>
                    </div>
                    {!isLabelOnlyMovement(event) && event.location ? (
                      <p className="mt-1 text-xs opacity-80">{event.location}</p>
                    ) : null}
                    {clientVisibleMovementNotes(event) ? (
                      <p className="mt-1 whitespace-pre-wrap text-xs opacity-80">
                        {clientVisibleMovementNotes(event)}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        ) : null}
      </Card.Body>
    </Card>
  );
}
