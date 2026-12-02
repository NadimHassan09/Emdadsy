import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';

/**
 * FIN-0004 / D-008: every amount between EMDAD and the trader is USD.
 * An order in another currency is refused with a clear message (carrier costs are separate).
 */
export const TRADER_CURRENCY = 'USD';

export const USD_ONLY_MESSAGE =
  'Orders must be in USD. Other currencies are not accepted. / يجب أن تكون الطلبات بالدولار الأمريكي فقط.';

/** Optional currency field that accepts only USD (any letter case); empty means USD. */
export function IsTraderCurrency(): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }) =>
      typeof value === 'string' ? (value.trim() === '' ? undefined : value.trim().toUpperCase()) : value,
    ),
    IsOptional(),
    IsIn([TRADER_CURRENCY], { message: USD_ONLY_MESSAGE }),
  );
}
