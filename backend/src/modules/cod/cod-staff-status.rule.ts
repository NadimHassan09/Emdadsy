import { BadRequestException } from '@nestjs/common';
import { CodRecordStatus } from '@prisma/client';

import { InvalidStateException } from '../../common/errors/domain-exceptions';

/**
 * FIN-0043 (R-011, R-017, D-010): staff only switch a COD between Pending and Available, in either
 * direction. "Paid out" is never set by hand (it follows a Settled settlement) and "Returned" is set
 * by the return flow only. A record that is paid out (legacy) or returned cannot be moved by staff.
 */
export const STAFF_COD_STATUSES = [CodRecordStatus.pending, CodRecordStatus.available] as const;
export type StaffCodStatus = (typeof STAFF_COD_STATUSES)[number];

export function isStaffCodStatus(status: unknown): status is StaffCodStatus {
  return (STAFF_COD_STATUSES as readonly unknown[]).includes(status);
}

export function assertStaffCodTransition(from: CodRecordStatus, to: CodRecordStatus): void {
  if (!isStaffCodStatus(to)) {
    throw new BadRequestException(
      'Staff can only set a COD to Pending or Available. / يمكن للموظفين تعيين التحصيل إلى "معلق" أو "متاح" فقط.',
    );
  }
  if (!isStaffCodStatus(from)) {
    throw new InvalidStateException(
      `This COD is ${from.replace('_', ' ')} and can no longer be changed by staff. / ` +
        'لا يمكن للموظفين تغيير حالة هذا التحصيل.',
    );
  }
}
