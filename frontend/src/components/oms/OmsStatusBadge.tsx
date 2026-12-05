import type { ReactElement } from 'react';

import { StatusBadge } from '@ds';

import {
  omsCommercialStatusBadgeKey,
  omsCommercialStatusLabel,
} from '../../lib/oms-commercial-status';

export function OmsStatusBadge({
  status,
  isArabic,
  className,
  needsInformation,
  partiallyDelivered,
  editedByClient,
}: {
  status: string;
  isArabic?: boolean;
  className?: string;
  needsInformation?: boolean;
  /** FIN-0222: delivered, with a completed return. A badge beside the status, not a status. */
  partiallyDelivered?: boolean;
  /** M1-07 (D-131.1): the client edited the order after confirming it; the admin has not approved it yet. */
  editedByClient?: boolean;
}): ReactElement {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {needsInformation ? (
        <StatusBadge status="failed delivery" isArabic={isArabic}>
          {isArabic ? 'طلب غير مكتمل' : 'Incomplete Order'}
        </StatusBadge>
      ) : null}
      <StatusBadge
        status={omsCommercialStatusBadgeKey(status)}
        isArabic={isArabic}
        className={className}
      >
        {omsCommercialStatusLabel(status, isArabic)}
      </StatusBadge>
      {editedByClient ? (
        <StatusBadge status="pending" isArabic={isArabic}>
          <span data-testid="edited-by-client">{isArabic ? 'عدّله العميل' : 'Edited by client'}</span>
        </StatusBadge>
      ) : null}
      {partiallyDelivered ? (
        <StatusBadge status="pending" isArabic={isArabic}>
          {isArabic ? 'سُلّم جزئياً' : 'Partially delivered'}
        </StatusBadge>
      ) : null}
    </span>
  );
}
