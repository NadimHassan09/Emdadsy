import { IsOptional, Matches } from 'class-validator';

import { EmptyToUndefined } from '../../../common/transformers/query-transform';
import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The owner's single dashboard: period (both optional = all time) and client. */
export class BusinessDashboardQueryDto {
  @EmptyToUndefined()
  @IsOptional()
  @Matches(DAY, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @EmptyToUndefined()
  @IsOptional()
  @Matches(DAY, { message: 'to must be YYYY-MM-DD' })
  to?: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsUuidLoose()
  companyId?: string;
}
