import { TrimString } from '../../../common/validators/trim-string';
import { LocationType } from '@prisma/client';
import { IsEnum, IsNumber, IsOptional, IsString, Length, Min } from 'class-validator';

import { EmptyToUndefined } from '../../../common/transformers/query-transform';
import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';

export class CreateLocationDto {
  @IsUuidLoose()
  warehouseId!: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsUuidLoose()
  parentId?: string;

  @TrimString()
  @IsString()
  @Length(1, 100, { message: 'Name is required and cannot be blank.' })
  name!: string;

  @IsOptional()
  @IsEnum(LocationType)
  type?: LocationType;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  barcode?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  maxWeightKg?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0)
  maxCbm?: number;
}
