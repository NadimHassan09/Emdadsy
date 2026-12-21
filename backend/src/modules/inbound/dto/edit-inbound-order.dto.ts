import { Type } from 'class-transformer';
import {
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

export class EditOrderLineDto {
  @IsUuidLoose()
  productId!: string;

  @IsNumber({ maxDecimalPlaces: 4 })
  @IsPositive()
  @Max(1_000_000, { message: 'Quantity must not exceed 1,000,000.' })
  quantity!: number;
}

/** D-151: the edit window of an inbound order. Only the fields sent are changed; the client never is. */
export class EditInboundOrderDto {
  @IsOptional()
  @IsDateString()
  expectedArrivalDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Notes must be at most 500 characters.' })
  notes?: string;

  /** The complete product list, one line per product. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => EditOrderLineDto)
  lines?: EditOrderLineDto[];

  @IsOptional()
  @IsIn(['admin', 'workers'])
  executionMode?: 'admin' | 'workers';

  /** Used only before the warehouse work starts; later the plan follows the quantities by itself. */
  @IsOptional()
  @IsObject()
  executionPlan?: Record<string, unknown>;

  /** The fingerprint the window was opened with (`edit-context`); a stale one is refused. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  editVersion?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'The edit note must be at most 500 characters.' })
  editNote?: string;
}
