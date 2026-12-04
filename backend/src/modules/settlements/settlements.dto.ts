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
  ValidateNested,
} from 'class-validator';

const STATUSES = ['draft', 'issued', 'settled', 'cancelled'] as const;
const SOURCE_TYPES = ['oms_order', 'inbound_order', 'outbound_order', 'billing_cycle'] as const;

export class ListSettlementsQueryDto {
  @IsOptional() @IsUUID() companyId?: string;
  @IsOptional() @IsIn(STATUSES) status?: (typeof STATUSES)[number];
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

export class SettleDto {
  @IsString() @MaxLength(200) paymentReference!: string;
}
