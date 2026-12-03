import { TrimString } from '../../../common/validators/trim-string';
import { ProductUom } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { IsMeasurementUpdate } from '../../../common/finance/product-measurements';

/** Partial update; `companyId` is immutable. Lot tracking remains server-owned; expiry requirement is editable. */
export class UpdateProductDto {
  @IsOptional()
  @IsBoolean()
  expiryTracking?: boolean;

  @IsOptional()
  @TrimString()
  @IsString()
  @Length(1, 200, { message: 'Name is required and cannot be blank.' })
  name?: string;

  @IsOptional()
  @IsString()
  @Length(1, 80)
  sku?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  barcode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  description?: string;

  @IsOptional()
  @IsEnum(ProductUom)
  uom?: ProductUom;

  @IsOptional()
  @IsInt()
  @Min(0)
  minStockThreshold?: number;

  /** FIN-0011: leave out to keep; can be changed but never removed (no empty, null or 0). */
  @IsMeasurementUpdate(2, 999999.99)
  lengthCm?: number;

  @IsMeasurementUpdate(2, 999999.99)
  widthCm?: number;

  @IsMeasurementUpdate(2, 999999.99)
  heightCm?: number;

  @IsMeasurementUpdate(4, 999999.9999)
  weightKg?: number;
}
