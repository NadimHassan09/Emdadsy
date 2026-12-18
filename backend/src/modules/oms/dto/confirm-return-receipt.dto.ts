import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  Min,
  ValidateNested,
} from 'class-validator';

import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';

/** M1-05 (D-134): one line of "Confirm return receipt": the good quantity, and where the rest goes. */
export class ConfirmReturnReceiptLineDto {
  @IsUuidLoose()
  lineId!: string;

  /** Units that came back good: 0 to the line's expected quantity (checked by the service). */
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  goodQuantity!: number;

  /**
   * Required by the service when good is below expected. D-146: `broken` = not put back into stock at
   * all (the form sends it); quarantine and scrap stay accepted.
   */
  @IsOptional()
  @IsIn(['broken', 'quarantine', 'scrap'])
  remainderDisposition?: 'broken' | 'quarantine' | 'scrap';
}

/**
 * POST /oms/orders/:id/confirm-return-receipt. No body (or no lines) keeps today's one-click full
 * receipt, which the bulk action and the batch page still send.
 */
export class ConfirmReturnReceiptDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ConfirmReturnReceiptLineDto)
  lines?: ConfirmReturnReceiptLineDto[];
}
