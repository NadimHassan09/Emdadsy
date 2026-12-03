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

import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';
import { IsOptionalMeasurement } from '../../../common/finance/product-measurements';

/** Lot tracking remains server-enforced (`trackingType: lot`). `expiryTracking` is optional (defaults false if omitted). */
export class CreateProductDto {
  @IsUuidLoose()
  companyId!: string;

  /** When true, receipts and picks require expiry dates on lots for this product. */
  @IsOptional()
  @IsBoolean()
  expiryTracking?: boolean;

  @TrimString()
  @IsString()
  @Length(1, 200, { message: 'Name is required and cannot be blank.' })
  name!: string;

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

  /** FIN-0011: optional for staff (above 0 when given); measured by the warehouse after the first inbound. */
  @IsOptionalMeasurement(2, 999999.99)
  lengthCm?: number;

  @IsOptionalMeasurement(2, 999999.99)
  widthCm?: number;

  @IsOptionalMeasurement(2, 999999.99)
  heightCm?: number;

  /** Kilograms; stored as `weight_kg` (decimal 10,4). */
  @IsOptionalMeasurement(4, 999999.9999)
  weightKg?: number;
}
