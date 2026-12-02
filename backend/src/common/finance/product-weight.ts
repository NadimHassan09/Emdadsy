import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNumber, Max, Min, ValidateIf } from 'class-validator';

/**
 * FIN-0011: every new product has a weight (kg, above 0, up to 4 decimals), and an edit may not
 * remove it. Fulfillment and shipping fees are calculated from it (FIN-0012).
 */
export const PRODUCT_WEIGHT_MESSAGE =
  'Weight (kg) is required and must be above 0. / الوزن (كغ) مطلوب ويجب أن يكون أكبر من 0.';

const toWeight = ({ value }: { value: unknown }) => {
  if (value === null) return null;
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : value;
};

/** Create: weight must be given. */
export function IsRequiredProductWeight(): PropertyDecorator {
  return applyDecorators(
    Transform(toWeight),
    IsNumber({ maxDecimalPlaces: 4 }, { message: PRODUCT_WEIGHT_MESSAGE }),
    Min(0.0001, { message: PRODUCT_WEIGHT_MESSAGE }),
    Max(999999.9999),
  );
}

/** Edit: leave out to keep the weight; when sent it must still be a weight (no clearing, no 0). */
export function IsProductWeightUpdate(): PropertyDecorator {
  return applyDecorators(
    Transform(toWeight),
    ValidateIf((_, v) => v !== undefined),
    IsNumber({ maxDecimalPlaces: 4 }, { message: PRODUCT_WEIGHT_MESSAGE }),
    Min(0.0001, { message: PRODUCT_WEIGHT_MESSAGE }),
    Max(999999.9999),
  );
}
