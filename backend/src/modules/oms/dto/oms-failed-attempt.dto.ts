import { IsOptional, IsString, MaxLength } from 'class-validator';

import { BulkApproveOmsOrdersDto } from './bulk-approve-oms-orders.dto';

/** M1-01 (D-127): "record failed attempt" adds a movement entry; the order status never changes. */
export class RecordFailedAttemptDto {
  /** Free staff comment, internal (the client sees the label only). Trimmed, at most 500 characters. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

/** One optional comment for the whole batch. */
export class BulkRecordFailedAttemptDto extends BulkApproveOmsOrdersDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}
