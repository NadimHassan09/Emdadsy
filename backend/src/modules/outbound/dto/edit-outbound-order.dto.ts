import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import { EditOrderLineDto } from '../../inbound/dto/edit-inbound-order.dto';

/** D-151: the edit window of an outbound order that has no OMS order. The client never changes. */
export class EditOutboundOrderDto {
  @IsOptional()
  @IsDateString()
  requiredShipDate?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Enter a destination address.' })
  destinationAddress?: string;

  /** Used only before the order is approved. */
  @IsOptional()
  @IsBoolean()
  requiresPacking?: boolean;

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
