import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Min,
  Max,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { OmsPaymentMethod } from '@prisma/client';

import { optionalStreetTransform } from '../../../common/utils/optional-street';
import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';
import { IsRecipientName, IsRecipientPhone } from '../../../common/validators/is-recipient-contact';
import { ShippingConfigDto } from '../../shipping/dto/shipping-config.dto';
import { IsOrderCurrencyCode } from '../../../common/money/request-currency';

/** Treat empty string / null as omitted so optional UUID fields do not fail validation. */
function emptyToUndefined({ value }: { value: unknown }): unknown {
  return value === '' || value === null ? undefined : value;
}
export class CreateOmsOrderLineDto {
  @IsUuidLoose()
  productId!: string;

  @IsNumber({ maxDecimalPlaces: 4 })
  @IsPositive()
  @Max(1_000_000, { message: 'Quantity must not exceed 1,000,000.' })
  requestedQuantity!: number;

  @IsOptional()
  @IsUuidLoose()
  specificLotId?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(99_999_999, { message: 'Unit price must not exceed 99,999,999.' })
  unitPrice?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  discountAmount?: number;
}

export class CreateOmsOrderDto extends ShippingConfigDto {
  @IsOptional()
  @IsUuidLoose()
  companyId?: string;

  @IsOptional()
  @IsString()
  destinationAddress?: string;

  @IsDateString()
  requiredShipDate!: string;

  @IsOptional()
  @IsString()
  carrier?: string;

  @IsOptional()
  @IsString()
  clientReference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Notes must be at most 500 characters.' })
  notes?: string;

  @IsOptional()
  @IsBoolean()
  requiresPacking?: boolean;

  @IsOptional()
  @IsString()
  @IsRecipientName()
  recipientName?: string;

  @IsOptional()
  @IsString()
  @IsRecipientPhone()
  recipientPhone?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  district?: string;

  @IsOptional()
  @IsString()
  addressLine1?: string;

  /** M2-08: optional; blank becomes null (stored as NULL, and clears the street on edit). */
  @IsOptional()
  @Transform(optionalStreetTransform)
  @IsString()
  addressLine2?: string | null;

  @IsOptional()
  @IsString()
  deliveryInstructions?: string;

  @IsOptional()
  @IsEnum(OmsPaymentMethod)
  paymentMethod?: OmsPaymentMethod;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  shippingFee?: number;

  /** D-162: the currency the prices were typed in. An edit never changes it. */
  @IsOrderCurrencyCode()
  currency?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUuidLoose()
  warehouseId?: string;

  /** Optional legacy link; new OMS-first flow leaves this unset. */
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUuidLoose()
  outboundOrderId?: string;

  @IsOptional()
  @IsString()
  storeChannel?: string;

  @IsOptional()
  @IsString()
  externalReference?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateOmsOrderLineDto)
  lines!: CreateOmsOrderLineDto[];
}

export class UpdateOmsOrderDto extends ShippingConfigDto {
  @IsOptional()
  @IsString()
  @IsRecipientName()
  recipientName?: string;

  @IsOptional()
  @IsString()
  @IsRecipientPhone()
  recipientPhone?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  district?: string;

  @IsOptional()
  @IsString()
  addressLine1?: string;

  /** M2-08: optional; blank becomes null (stored as NULL, and clears the street on edit). */
  @IsOptional()
  @Transform(optionalStreetTransform)
  @IsString()
  addressLine2?: string | null;

  @IsOptional()
  @IsString()
  deliveryInstructions?: string;

  @IsOptional()
  @IsString()
  destinationAddress?: string;

  @IsOptional()
  @IsDateString()
  requiredShipDate?: string;

  @IsOptional()
  @IsString()
  carrier?: string;

  @IsOptional()
  @IsString()
  trackingNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Notes must be at most 500 characters.' })
  notes?: string;

  @IsOptional()
  @IsString()
  clientReference?: string;

  @IsOptional()
  @IsEnum(OmsPaymentMethod)
  paymentMethod?: OmsPaymentMethod;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  shippingFee?: number;

  /**
   * M1-07 (D-131.2): the COD amount typed in by hand. It marks the order `codAmountManual`, so a later
   * product or quantity change keeps it (with a warning). Staff only; never accepted from a client.
   * D-151: 0 is allowed (nothing is collected).
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(99_999_999, { message: 'COD amount must not exceed 99,999,999.' })
  codAmount?: number;

  /**
   * M1-07 (D-131): the complete new product list (one line per product). Clients: before picking starts,
   * while no COD record exists. Staff: in any status (D-151); the stock follows by the difference.
   */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateOmsOrderLineDto)
  lines?: CreateOmsOrderLineDto[];

  /** D-162: the currency the prices were typed in. An edit never changes it. */
  @IsOrderCurrencyCode()
  currency?: string;

  /** Legacy only: set null to unlink. Prefer approve flow to create outbound. */
  @IsOptional()
  @Transform(({ value }) => (value === '' ? undefined : value))
  @IsUuidLoose()
  outboundOrderId?: string | null;

  @IsOptional()
  @IsString()
  storeChannel?: string;

  @IsOptional()
  @IsString()
  externalReference?: string;

  /** D-151: the fingerprint the edit window was opened with (`edit-context`); refused when it is stale. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  editVersion?: string;

  /** D-151: an optional note on why staff edited the order; kept in the history and the finance audit. */
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'The edit note must be at most 500 characters.' })
  editNote?: string;
}

export class AllocateOmsOrderDto {
  @IsOptional()
  @IsUuidLoose()
  warehouseId?: string;
}

export class ApproveOmsOrderDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  shippingFee?: number;
}

export class RejectOmsOrderDto {
  @IsOptional()
  @IsString()
  reason?: string;
}

export class RevertOmsDeliveryDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  reason!: string;
}

/** M1-07 (D-131): change the carrier before the carrier has the parcel. */
export class ChangeOmsCarrierDto {
  /** The new carrier. Omit it to only cancel and unlink the current shipment (the order returns to Shipping Details). */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  shippingProviderCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  shippingServiceId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  shippingHubId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  /** The admin cancelled the shipment in the carrier portal (carriers without a cancel API). */
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}
