import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, Max,
  Min } from 'class-validator';

import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';

/** Plan fields without the client: used when a plan is created together with a new client. */
export class BillingPlanFieldsDto {
  @IsOptional()
  @IsIn(['custom', 'template'])
  planType?: 'custom' | 'template';

  @IsOptional()
  @IsUuidLoose()
  templateId?: string | null;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsBoolean()
  autoRenew?: boolean;

  @IsInt()
  @Min(1)
  cycleLengthDays!: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  fixedSubscriptionFee?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  inboundOrderFee?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  outboundOrderFee?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  outboundBaseFee?: number;

  /** Fee per OMS order in USD (covers fulfilment and outbound of that order). */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  omsOrderFee?: number;

  /** Percent of the collected COD amount, 0 to 100. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  codFeePercent?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  outboundIncludedItems?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  outboundAdditionalItemFee?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  packagingFee?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  qualityCheckFee?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  excessVolumeFeePerDay?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  excessWeightFeePerDay?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  reservedVolume?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  reservedWeight?: number;

  /** Optional ISO start for the first billing cycle (defaults to now). */
  @IsOptional()
  @IsDateString()
  cycleStartsAt?: string;
}

export class CreateBillingPlanDto extends BillingPlanFieldsDto {
  @IsUuidLoose()
  companyId!: string;
}
