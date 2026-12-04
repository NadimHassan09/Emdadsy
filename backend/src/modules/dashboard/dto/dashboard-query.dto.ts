import { IsIn, IsOptional, IsUUID } from 'class-validator';

import { EmptyToUndefined } from '../../../common/transformers/query-transform';

export const DASHBOARD_PERIODS = ['7', '30', '90'] as const;
export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number];

/** Optional scoping filters for Main Dashboard endpoints (M1-08). */
export class DashboardQueryDto {
  @EmptyToUndefined()
  @IsOptional()
  @IsUUID()
  warehouseId?: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsIn(DASHBOARD_PERIODS)
  period?: DashboardPeriod;
}
