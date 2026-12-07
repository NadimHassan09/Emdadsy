import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';

import { PaginationDto } from '../../../common/dto/pagination.dto';
import { EmptyToUndefined, QueryBoolOptional } from '../../../common/transformers/query-transform';
import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';

/** Trim query strings so `+`/spaces do not bypass filters or confuse validators. */
function QueryTrimmedString() {
  return Transform(({ value }: { value: unknown }) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string') return value;
    const t = value.trim();
    return t === '' ? undefined : t;
  });
}

export class ListProductsQueryDto extends PaginationDto {
  @EmptyToUndefined()
  @IsOptional()
  @IsUuidLoose()
  companyId?: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  search?: string;

  /** Substring filter on product name (case-insensitive). Named `productName` to avoid query/`name` collisions. */
  @QueryTrimmedString()
  @IsOptional()
  @IsString()
  productName?: string;

  /** Substring filter on SKU (case-insensitive). */
  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  sku?: string;

  /** Substring filter on barcode (case-insensitive). */
  @QueryTrimmedString()
  @IsOptional()
  @IsString()
  productBarcode?: string;

  @QueryBoolOptional()
  @IsOptional()
  @IsBoolean()
  includeArchived?: boolean;

  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  status?: string;

  /**
   * Owner report (2026-12-07): the client Inventory cards filter the whole catalogue on the server.
   * Available = on hand - reserved; out of stock: 0 or less; low: up to the product's minimum stock
   * threshold (5 when none is set); in stock: above it.
   */
  @EmptyToUndefined()
  @IsOptional()
  @IsIn(['in_stock', 'low_stock', 'out_of_stock'])
  stockLevel?: 'in_stock' | 'low_stock' | 'out_of_stock';

  /** Also return `stockLevelCounts` for the whole filtered catalogue (the client Inventory cards). */
  @QueryBoolOptional()
  @IsOptional()
  @IsBoolean()
  withStockLevels?: boolean;

  /** Export only: `xlsx` (default) or `csv`. Ignored by the list endpoint. */
  @EmptyToUndefined()
  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv';
}

