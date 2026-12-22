import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';

import { EmptyToUndefined } from '../../../common/transformers/query-transform';
import { OMS_ORDER_DATE_MODES, type OmsOrderDateMode } from '../oms-order-status-filter.util';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Filters for admin OMS Order summary status aggregation. */
export class OmsDashboardOrderSummaryQueryDto {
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
  @IsUUID()
  companyId?: string;
}
