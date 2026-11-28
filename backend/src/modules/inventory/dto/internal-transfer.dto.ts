import { Type } from 'class-transformer';
import { IsNumber, IsOptional, IsPositive, Max } from 'class-validator';

import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';

export class InternalTransferDto {
  @IsOptional()
  @IsUuidLoose()
  companyId?: string;

  @IsUuidLoose()
  productId!: string;

  /** Required when the product is lot-tracked. */
  @IsOptional()
  @IsUuidLoose()
  lotId?: string;

  @IsUuidLoose()
  fromLocationId!: string;

  @IsUuidLoose()
  toLocationId!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @IsPositive()
  @Max(1_000_000, { message: 'Quantity must not exceed 1,000,000.' })
  quantity!: number;
}
