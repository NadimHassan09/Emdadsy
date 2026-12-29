import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { CALCULATED_FIELDS, type CalculatedField } from './settlement-amounts';

const STATUSES = ['draft', 'issued', 'settled', 'cancelled'] as const;
const SOURCE_TYPES = ['oms_order', 'inbound_order', 'outbound_order', 'billing_cycle'] as const;

export class ListSettlementsQueryDto {
  @IsOptional() @IsUUID() companyId?: string;
  @IsOptional() @IsIn(STATUSES) status?: (typeof STATUSES)[number];
  /** D-179: every settlement that has this currency; one with both is found under each. */
  @IsOptional() @IsIn(['SYP', 'USD']) currency?: 'SYP' | 'USD';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class CreateSettlementDto {
  @IsUUID() companyId!: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) periodFrom?: string | null;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) periodTo?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string | null;
  /** FIN-0094: fill the draft with every eligible item of the client (in the period). */
  @IsOptional() @IsBoolean() build?: boolean;
}

export class SettlementItemRefDto {
  @IsIn(SOURCE_TYPES) sourceType!: (typeof SOURCE_TYPES)[number];
  @IsUUID() sourceId!: string;
}

export class AddSettlementItemsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => SettlementItemRefDto)
  items!: SettlementItemRefDto[];
  @IsOptional() @IsString() @MaxLength(500) reason?: string | null;
}

export class ReasonDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class RequiredReasonDto {
  @IsString() @MaxLength(500) reason!: string;
}

export class CustomLineDto {
  @IsString() @MaxLength(300) description!: string;
  @IsString() @Matches(/^-?\d+(\.\d{1,2})?$/, { message: 'Enter an amount like 12.50 or -12.50.' }) amount!: string;
  @IsString() @MaxLength(500) reason!: string;

  /** D-176: needed when the settlement has both currencies. */
  @IsOptional() @IsIn(['SYP', 'USD']) currency?: 'SYP' | 'USD';
}

export class CorrectionLineDto {
  @IsUUID() correctsLineId!: string;
  @IsString() @Matches(/^-?\d+(\.\d{1,2})?$/, { message: 'Enter an amount like 12.50 or -12.50.' }) amount!: string;
  @IsString() @MaxLength(500) reason!: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string | null;
}

export class ShippingFeeDto {
  @IsString() @Matches(/^\d+(\.\d{1,2})?$/, { message: 'Enter a shipping fee like 3.50.' }) shippingFee!: string;
  @IsString() @MaxLength(500) reason!: string;
}

const AMOUNT = /^\d+(\.\d{1,2})?$/;
const AMOUNT_MESSAGE = 'Enter an amount like 3.50 (0 or more, at most 2 decimals).';

/** D-143: the amounts of one line to change (only those the line type has), with a reason. */
export class LineAmountsDto {
  @IsOptional() @IsString() @Matches(AMOUNT, { message: AMOUNT_MESSAGE }) codAmount?: string;
  @IsOptional() @IsString() @Matches(AMOUNT, { message: AMOUNT_MESSAGE }) codFee?: string;
  @IsOptional() @IsString() @Matches(AMOUNT, { message: AMOUNT_MESSAGE }) fulfillmentFee?: string;
  @IsOptional() @IsString() @Matches(AMOUNT, { message: AMOUNT_MESSAGE }) shippingFee?: string;
  @IsOptional() @IsString() @Matches(AMOUNT, { message: AMOUNT_MESSAGE }) carrierCost?: string;
  @IsOptional() @IsString() @Matches(AMOUNT, { message: AMOUNT_MESSAGE }) subscriptionFee?: string;
  @IsOptional() @IsString() @Matches(/^-?\d+(\.\d{1,2})?$/, { message: 'Enter an amount like 12.50 or -12.50.' }) adjustment?: string;
  /** D-176: "Back to the calculated price", on a lira line: the typed amounts to take away. */
  @IsOptional() @IsArray() @ArrayMaxSize(CALCULATED_FIELDS.length) @IsIn(CALCULATED_FIELDS, { each: true }) calculated?: CalculatedField[];
  @IsString() @MaxLength(500) reason!: string;
}

/** D-173: what the person read in the Issue window. Required when the settlement has lira orders. */
export class IssueSettlementDto {
  @IsOptional() @IsString() @Matches(/^-?\d{1,12}$/, { message: 'Enter a whole number of SYP.' }) expectedNetSyp?: string;
  @IsOptional() @IsString() @Matches(/^\d{1,6}(\.\d{1,6})?$/, { message: 'Enter an exchange rate like 140.' }) expectedRate?: string;
}

/** D-174: a special rate for this settlement as typed, or null for the global one. The service checks the number. */
export class SettlementRateDto {
  @ValidateIf((dto: SettlementRateDto) => dto.newSypPerUsd !== null)
  @IsString()
  @MaxLength(20)
  newSypPerUsd!: string | null;

  /** The person answered "Yes, this is right" to a rate more than 25% away from the global one. */
  @IsOptional() @IsBoolean() confirmBigChange?: boolean;
}

export class SettleDto {
  @IsString() @MaxLength(200) paymentReference!: string;

  /** D-175: which currency was paid. Needed while two of them are open. */
  @IsOptional() @IsIn(['SYP', 'USD']) currency?: 'SYP' | 'USD';
}
