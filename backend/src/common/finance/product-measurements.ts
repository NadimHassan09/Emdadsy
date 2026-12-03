import { BadRequestException, applyDecorators } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsNumber, IsOptional, Max, Min, ValidateIf } from 'class-validator';

/**
 * FIN-0011: weight and dimensions of a product are measured by warehouse staff, never entered by the
 * client. A new product may be created without them and used on inbound orders; once its first inbound
 * order is completed it is listed on Needs attention for measuring. Until weight, length, width and
 * height are all entered (above 0) it cannot be put on a new OMS or outbound order. Once entered they
 * can be changed but not removed.
 */
export const MEASUREMENT_MESSAGE =
  'Weight and dimensions must be above 0. / يجب أن يكون الوزن والأبعاد أكبر من 0.';
export const MEASUREMENT_REMOVE_MESSAGE =
  'Weight and dimensions can be changed but not removed. / يمكن تغيير الوزن والأبعاد لكن لا يمكن حذفها.';

export type Measurable = {
  sku?: string | null;
  weightKg?: Prisma.Decimal.Value | null;
  lengthCm?: Prisma.Decimal.Value | null;
  widthCm?: Prisma.Decimal.Value | null;
  heightCm?: Prisma.Decimal.Value | null;
};

export const MEASUREMENT_FIELDS = ['weightKg', 'lengthCm', 'widthCm', 'heightCm'] as const;

const positive = (v: Prisma.Decimal.Value | null | undefined) =>
  v != null && v !== '' && new Prisma.Decimal(v).gt(0);

export function isProductMeasured(p: Measurable): boolean {
  return MEASUREMENT_FIELDS.every((f) => positive(p[f]));
}

export function unmeasuredProductsMessage(skus: string[]): string {
  const list = skus.join(', ');
  return (
    `Not measured yet: ${list}. The warehouse enters weight and dimensions after the product's first inbound order; ` +
    `until then it can only be used on inbound orders. / لم يُقَس بعد: ${list}. يُدخل المستودع الوزن والأبعاد بعد ` +
    `أول طلب وارد للمنتج؛ وحتى ذلك الحين لا يمكن استخدامه إلا في الطلبات الواردة.`
  );
}

/** Refuses a new OMS or outbound order that contains a product without weight and dimensions. */
export function assertProductsMeasured(products: Measurable[]): void {
  const missing = products.filter((p) => !isProductMeasured(p)).map((p) => p.sku ?? '?');
  if (missing.length) throw new BadRequestException(unmeasuredProductsMessage(missing));
}

const toNumber = ({ value }: { value: unknown }) => {
  if (value === null) return null;
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : value;
};

/** Staff create: optional; when given it must be above 0. */
export function IsOptionalMeasurement(decimals: number, max: number): PropertyDecorator {
  return applyDecorators(
    IsOptional(),
    Transform(toNumber),
    ValidateIf((_, v) => v !== undefined && v !== null),
    IsNumber({ maxDecimalPlaces: decimals }, { message: MEASUREMENT_MESSAGE }),
    Min(Number(`1e-${decimals}`), { message: MEASUREMENT_MESSAGE }),
    Max(max),
  );
}

/** Staff edit: leave out to keep; when sent it must be above 0 (empty, null or 0 never remove it). */
export function IsMeasurementUpdate(decimals: number, max: number): PropertyDecorator {
  return applyDecorators(
    Transform(toNumber),
    ValidateIf((_, v) => v !== undefined),
    IsNumber({ maxDecimalPlaces: decimals }, { message: MEASUREMENT_REMOVE_MESSAGE }),
    Min(Number(`1e-${decimals}`), { message: MEASUREMENT_MESSAGE }),
    Max(max),
  );
}
