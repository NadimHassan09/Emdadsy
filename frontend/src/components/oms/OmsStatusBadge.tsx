import type { ReactElement } from 'react';

import { StatusBadge } from '@ds';

import {
  omsCommercialStatusBadgeKey,
  omsCommercialStatusLabel,
} from '../../lib/oms-commercial-status';
import { isArabicUi } from '../../lib/ui-text';

export function OmsStatusBadge({
  status,
  isArabic = isArabicUi(),
  className,
  needsInformation,
  partiallyDelivered,
  editedByClient,
  needsFollowUp,
}: {
  status: string;
  isArabic?: boolean;
  className?: string;
  needsInformation?: boolean;
  /** FIN-0222: delivered, with a completed return. A badge beside the status, not a status. */
  partiallyDelivered?: boolean;
  /** M1-07 (D-131.1): the client edited the order after confirming it; the admin has not approved it yet. */
  editedByClient?: boolean;
  /** M1-03 (D-135): contact failures reached the threshold. A badge beside the status, not a status. */
  needsFollowUp?: boolean;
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
      {needsFollowUp ? (
        <StatusBadge status="failed delivery" isArabic={isArabic}>
          <span data-testid="needs-follow-up">{isArabic ? 'يحتاج متابعة' : 'Needs follow-up'}</span>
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
