import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

import { EmptyToUndefined } from '../../../../common/transformers/query-transform';
import { OMS_ORDER_DATE_MODES, type OmsOrderDateMode } from '../../../oms/oms-order-status-filter.util';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Filters for OMS order status aggregation (no pagination). */
export class ClientOmsStatusSummaryQueryDto {
  @EmptyToUndefined()
  @IsOptional()
  @Matches(DAY, { message: 'createdFrom must be YYYY-MM-DD' })
  createdFrom?: string;

  @EmptyToUndefined()
  @IsOptional()
  @Matches(DAY, { message: 'createdTo must be YYYY-MM-DD' })
  createdTo?: string;

  @EmptyToUndefined()
  @IsOptional()
  @Matches(DAY, { message: 'dateFrom must be YYYY-MM-DD' })
  dateFrom?: string;

  @EmptyToUndefined()
  @IsOptional()
  @Matches(DAY, { message: 'dateTo must be YYYY-MM-DD' })
  dateTo?: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsIn(OMS_ORDER_DATE_MODES, { message: 'dateMode must be created, closed or shipped' })
  dateMode?: OmsOrderDateMode;

  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  storeChannel?: string;
}
