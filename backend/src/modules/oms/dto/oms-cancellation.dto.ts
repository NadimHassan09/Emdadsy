import { IsBoolean, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

import { BulkApproveOmsOrdersDto } from './bulk-approve-oms-orders.dto';

/** FIN-0181 / FIN-0197: staff cancel (reason checked in the service; a client may omit it). */
export class CancelOmsOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  /** D-092: also ask the carrier to cancel (Sila only), after the cancel is saved. */
  @IsOptional()
  @IsBoolean()
  alsoCancelAtCarrier?: boolean;
}

/** FIN-0181: one reason for the whole batch. */
export class BulkCancelOmsOrdersDto extends BulkApproveOmsOrdersDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

/** D-095: revert reason (required for staff, optional for a client). */
export class RevertCancelOmsOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

/** D-091 "Goods are back": original location id -> chosen location id, for rows that need one. */
export class RestoreCancelledStockDto {
  @IsOptional()
  @IsObject()
  locations?: Record<string, string>;
}

/** FIN-0188: closing a live shipment follow-up. */
export class CancelShipmentHandledDto {
  @IsString()
  @MaxLength(1000)
  note!: string;
}
