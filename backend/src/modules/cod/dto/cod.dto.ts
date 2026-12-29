import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { CodRecordStatus } from '@prisma/client';

import { PaginationDto } from '../../../common/dto/pagination.dto';
import { IsOrderCurrencyCode } from '../../../common/money/request-currency';
import { EmptyToUndefined } from '../../../common/transformers/query-transform';
import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';
import { REPORT_DIRECTIONS } from '../../../pdf/report-order';
import { COD_REPORT_GROUPS, COD_REPORT_SORTS, type CodReportLayout } from '../cod-report-layout';
import { STAFF_COD_STATUSES, type StaffCodStatus } from '../cod-staff-status.rule';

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

  /** D-165: the currency of `amountMin` and `amountMax`; without it they are dollars. */
  @EmptyToUndefined()
  @IsOptional()
  @IsOrderCurrencyCode()
  amountCurrency?: string;

  /** Export only: `xlsx` (default) or `csv`. Declared because the global pipe forbids unknown query keys. */
  @EmptyToUndefined()
  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv';
}

/** Most ticked rows one export takes (same cap as the OMS orders export). */
export const COD_EXPORT_MAX_IDS = 500;

/**
 * POST /cod/records/export(.pdf) (owner 2026-12-07): the export follows the page. With `ids` (the ticked
 * rows) the file holds only those records, still inside the filters and the user's company access;
 * without, it holds the whole filtered list. A body, because many ids do not fit in a URL.
 */
export class CodRecordsExportDto extends ListCodRecordsQueryDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(COD_EXPORT_MAX_IDS)
  @IsUuidLoose({ each: true })
  ids?: string[];

  /** P-007: the language of the PDF report. */
  @IsOptional()
  @IsIn(['ar', 'en'])
  lang?: 'ar' | 'en';

  /** P-007 (client 2026-12-22): how the PDF is sorted and grouped; without them, as the list on the page. */
  @IsOptional()
  @IsIn(COD_REPORT_SORTS)
  sort?: CodReportLayout['sort'];

  @IsOptional()
  @IsIn(REPORT_DIRECTIONS)
  dir?: CodReportLayout['dir'];

  @IsOptional()
  @IsIn(COD_REPORT_GROUPS)
  group?: CodReportLayout['group'];
}

export const COD_ADJUSTMENT_REASON_MESSAGE =
  'A reason is required to correct the COD amount. / يجب ذكر سبب تعديل مبلغ الدفع عند الاستلام.';
export const REASON_TOO_LONG_MESSAGE = 'The reason can be at most 500 characters. / يجب ألا يتجاوز السبب 500 حرف.';

export class CreateCodAdjustmentDto {
  @IsNumber({ maxDecimalPlaces: 4 })
  amount!: number;

  /** FIN-0049: a correction of the current amount always says why. */
  // Validation stops at the first error and runs these bottom-up: "required" must be the last one.
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(500, { message: REASON_TOO_LONG_MESSAGE })
  @MinLength(3, { message: COD_ADJUSTMENT_REASON_MESSAGE })
  @IsString({ message: COD_ADJUSTMENT_REASON_MESSAGE })
  reason!: string;
}

export const ZERO_COD_REASON_REQUIRED_MESSAGE =
  'A reason is required to set the COD to 0. / يجب ذكر سبب تصفير مبلغ الدفع عند الاستلام.';

/** D-142: set a delivered order's COD to 0 (broken product); the reason is required and audited. */
export class ZeroCodAfterDeliveryDto {
  // Validation stops at the first error and runs these bottom-up: "required" must be the last one.
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(500, { message: REASON_TOO_LONG_MESSAGE })
  @MinLength(3, { message: ZERO_COD_REASON_REQUIRED_MESSAGE })
  @IsString({ message: ZERO_COD_REASON_REQUIRED_MESSAGE })
  reason!: string;
}

/** FIN-0043: staff set only Pending or Available. */
export class UpdateCodStatusDto {
  @IsIn(STAFF_COD_STATUSES)
  status!: StaffCodStatus;
}

export class SetCodStatusByScanDto {
  @IsString()
  @MaxLength(500)
  code!: string;

  @IsIn(STAFF_COD_STATUSES)
  status!: StaffCodStatus;
}

export const SET_COD_REASON_REQUIRED_MESSAGE =
  'A reason is required to change the COD. / يجب ذكر سبب تعديل مبلغ الدفع عند الاستلام.';

/** D-146: one broken product of the order and how many of its units are broken. */
export class BrokenUnitDto {
  @IsUuidLoose()
  productId!: string;

  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  quantity!: number;
}

/**
 * D-146: staff set the COD to a new amount (0 allowed), or let the server take the broken units off it
 * at their order-line price. The reason is required and audited.
 */
export class SetCodAmountDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(1_000_000_000)
  amount?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => BrokenUnitDto)
  brokenUnits?: BrokenUnitDto[];

  // Validation stops at the first error and runs these bottom-up: "required" must be the last one.
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(500, { message: REASON_TOO_LONG_MESSAGE })
  @MinLength(3, { message: SET_COD_REASON_REQUIRED_MESSAGE })
  @IsString({ message: SET_COD_REASON_REQUIRED_MESSAGE })
  reason!: string;
}
