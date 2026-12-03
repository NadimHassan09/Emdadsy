import { IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, Min, MinLength } from 'class-validator';

import { TrimString } from '../../../common/validators/trim-string';

/**
 * FIN-0039 / FIN-0213: a manual carrier cost (USD, or SYP with the admin's rate), or only the rate
 * for the carrier's own SYP cost. `carrierCostUsd` is the older USD-only form, still accepted.
 */
export class AdjustCarrierCostDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0, { message: 'Carrier cost must be a non-negative number.' })
  carrierCostUsd?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0, { message: 'Carrier cost must be a non-negative number.' })
  amount?: number;

  @IsOptional()
  @IsIn(['USD', 'SYP'])
  currency?: 'USD' | 'SYP';

  /** SYP per 1 USD, in the same pound unit as the amount. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001, { message: 'The exchange rate must be above 0.' })
  fxRate?: number;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'The exchange rate date must be YYYY-MM-DD.' })
  fxRateDate?: string;

  @TrimString()
  @IsString()
  @IsNotEmpty({ message: 'A reason is required when adjusting the carrier cost.' })
  @MinLength(3, { message: 'A reason is required when adjusting the carrier cost.' })
  reason!: string;
}
