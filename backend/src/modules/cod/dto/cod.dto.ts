import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { CodRecordStatus } from '@prisma/client';

import { PaginationDto } from '../../../common/dto/pagination.dto';
import { EmptyToUndefined } from '../../../common/transformers/query-transform';
import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';

export class ListCodRecordsQueryDto extends PaginationDto {
  @EmptyToUndefined()
  @IsOptional()
  @IsUuidLoose()
  companyId?: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsEnum(CodRecordStatus)
  status?: CodRecordStatus;

  @EmptyToUndefined()
  @IsOptional()
  @IsUuidLoose()
  omsOrderId?: string;

  /** Matches order number, client name, or recipient name. */
  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsDateString()
  createdFrom?: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsDateString()
  createdTo?: string;

  @EmptyToUndefined()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  amountMin?: number;

  @EmptyToUndefined()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  amountMax?: number;

  /** Export only: `xlsx` (default) or `csv`. Declared because the global pipe forbids unknown query keys. */
  @EmptyToUndefined()
  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv';
}

export class CreateCodAdjustmentDto {
  @IsNumber({ maxDecimalPlaces: 4 })
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class UpdateCodStatusDto {
  @IsEnum(CodRecordStatus)
  status!: CodRecordStatus;
}

export class SetCodStatusByScanDto {
  @IsString()
  @MaxLength(500)
  code!: string;

  @IsEnum(CodRecordStatus)
  status!: CodRecordStatus;
}

export class BulkCodStatusDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  ids!: string[];

  @IsIn(['pending', 'available'])
  status!: 'pending' | 'available';
}

export class CorrectCodAmountDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount!: number;

  @IsString()
  @MaxLength(500)
  reason!: string;
}
