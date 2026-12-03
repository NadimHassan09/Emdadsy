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

/** Client portal product create — `companyId` is taken from the JWT. */
export class ClientCreateProductDto {
  @IsOptional()
  @IsBoolean()
  expiryTracking?: boolean;

  @IsString()
  @Length(1, 200)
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

  // FIN-0011: no weight or dimensions here: the warehouse measures the product after its first
  // inbound order. Sending them is refused (unknown fields are not allowed).
}
