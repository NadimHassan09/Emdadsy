import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { OmsPaymentMethod } from '@prisma/client';

import { optionalStreetTransform } from '../../../../common/utils/optional-street';
import { IsUuidLoose } from '../../../../common/validators/is-uuid-loose';
import { IsRecipientName, IsRecipientPhone } from '../../../../common/validators/is-recipient-contact';
import { IsOrderCurrencyCode } from '../../../../common/money/request-currency';

export class CreateClientOmsOrderLineDto {
  @IsUuidLoose()
  productId!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 }, { message: 'Requested quantity must be a number with up to 4 decimal places.' })
  @IsPositive({ message: 'Requested quantity must be a positive number greater than zero.' })
  @Max(1_000_000, { message: 'Requested quantity must not exceed 1,000,000.' })
  requestedQuantity!: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Unit price must be a whole number (no decimals).' })
  @Min(0, { message: 'Unit price cannot be negative.' })
  @Max(99_999_999, { message: 'Unit price must not exceed 99,999,999.' })
  unitPrice?: number;
}

export class CreateClientOmsOrderDto {
  @IsDateString()
  requiredShipDate!: string;

  @IsString()
  @IsNotEmpty({ message: 'Recipient name is required.' })
  @IsRecipientName()
  recipientName!: string;

  @IsString()
  @IsNotEmpty({ message: 'Recipient phone is required.' })
  @IsRecipientPhone()
  recipientPhone!: string;

  @IsOptional()
  @IsString()
  shippingPhoneCountry?: string;

  @IsString()
  @IsNotEmpty({ message: 'Governorate is required.' })
  @MinLength(1)
  city!: string;

  @IsString()
  @IsNotEmpty({ message: 'City/Region is required.' })
  @MinLength(1)
  district!: string;

  @IsString()
  @IsNotEmpty({ message: 'Town/Neighborhood is required.' })
  @MinLength(1)
  addressLine1!: string;

  /** M2-08: optional; blank becomes null. */
  @IsOptional()
  @Transform(optionalStreetTransform)
  @IsString()
  addressLine2?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 8 })
  shippingReceiverLat?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 8 })
  shippingReceiverLng?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  babelNeighbourhoodId?: number;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  storeChannel?: string;

  @IsEnum(OmsPaymentMethod)
  @IsNotEmpty({ message: 'Payment method is required.' })
  paymentMethod!: OmsPaymentMethod;

  /** D-162: the currency the prices were typed in. */
  @IsOrderCurrencyCode()
  currency?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateClientOmsOrderLineDto)
  lines!: CreateClientOmsOrderLineDto[];
}
