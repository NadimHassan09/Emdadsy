import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';

/** P-008: one product line of the order as staff saved it (before approval only). */
export class UpdateInboundPlanLineDto {
  @IsUuidLoose()
  productId!: string;

  @IsNumber({ maxDecimalPlaces: 4 })
  @IsPositive()
  @Max(1_000_000, { message: 'Quantity must not exceed 1,000,000.' })
  expectedQuantity!: number;
}

export class UpdateInboundPlanDto {
  @IsOptional()
  @IsIn(['admin', 'workers'])
  executionMode?: 'admin' | 'workers';

  @IsOptional()
  @IsObject()
  executionPlan?: Record<string, unknown>;

  @IsOptional()
  @IsDateString()
  expectedArrivalDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Notes must be at most 500 characters.' })
  notes?: string;

  /** P-008: the order's products and quantities; replaces its lines (draft / awaiting approval only). */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'Add at least one product line.' })
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => UpdateInboundPlanLineDto)
  lines?: UpdateInboundPlanLineDto[];
}
