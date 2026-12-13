import { BadRequestException, applyDecorators } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsNumber, IsOptional, Max, Min, ValidateIf } from 'class-validator';

/**
 * FIN-0011: weight and dimensions of a product are measured by warehouse staff, never entered by the
 * client. A new product may be created without them and used on inbound orders; once its first inbound
 * order is completed it is listed on Needs attention for measuring. Until weight, length, width and
 * height are all entered (above 0) it cannot be put on a new direct outbound order, and an OMS order
 * with it waits at admin approval (owner 2026-12-13: the OMS order itself is accepted). Once entered they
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

/** Refuses a new direct outbound order that contains a product without weight and dimensions. */
export function assertProductsMeasured(products: Measurable[]): void {
  const missing = products.filter((p) => !isProductMeasured(p)).map((p) => p.sku ?? '?');
  if (missing.length) throw new BadRequestException(unmeasuredProductsMessage(missing));
}

/** The SKUs on an order that still need weight or dimensions, once each, in line order. */
export function unmeasuredSkus(products: Array<Measurable | null | undefined>): string[] {
  const out: string[] = [];
  for (const p of products) {
    if (!p || isProductMeasured(p)) continue;
    const sku = p.sku ?? '?';
    if (!out.includes(sku)) out.push(sku);
  }
  return out;
}

/**
 * Owner 2026-12-13: an OMS order is never refused for missing measurements (the client's store must
 * get its order number back). It is accepted, marked "needs measuring", and waits here, at admin
 * approval, until the warehouse enters weight and dimensions on the product; then it continues.
 */
export function assertOrderMeasuredForApproval(products: Array<Measurable | null | undefined>): void {
  const missing = unmeasuredSkus(products);
  if (!missing.length) return;
  const list = missing.join(', ');
  throw new BadRequestException(
    `Waiting for measurements: ${list}. The warehouse enters the weight and dimensions on the product, then this order can be approved. / ` +
      `بانتظار قياس المنتجات: ${list}. يُدخل المستودع الوزن والأبعاد على المنتج، ثم يمكن اعتماد هذا الطلب.`,
  );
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

/**
 * Owner 2026-12-13: once an order is approved (in the warehouse), a product added by a staff edit must
 * already be measured; only orders still before approval may carry unmeasured products (held there).
 */
export function assertAddedProductsMeasured(products: Array<Measurable | null | undefined>): void {
  const missing = unmeasuredSkus(products);
  if (!missing.length) return;
  const list = missing.join(', ');
  throw new BadRequestException(
    `Not measured yet: ${list}. This order is already approved, so only measured products can be added; enter the weight and dimensions on the product first. / ` +
      `لم يُقَس بعد: ${list}. هذا الطلب معتمد، فلا يمكن إضافة إلا منتجات مقاسة؛ أدخل الوزن والأبعاد على المنتج أولاً.`,
  );
}
