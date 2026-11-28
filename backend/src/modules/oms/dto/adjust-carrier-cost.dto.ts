import { IsNotEmpty, IsNumber, IsString, Min, MinLength } from 'class-validator';

import { TrimString } from '../../../common/validators/trim-string';

export class AdjustCarrierCostDto {
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0, { message: 'Carrier cost must be a non-negative number.' })
  carrierCostUsd!: number;

  @TrimString()
  @IsString()
  @IsNotEmpty({ message: 'A reason is required when adjusting the carrier cost.' })
  @MinLength(3, { message: 'A reason is required when adjusting the carrier cost.' })
  reason!: string;
}
