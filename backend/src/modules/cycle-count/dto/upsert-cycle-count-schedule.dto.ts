import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';
import {
  MAX_CYCLE_COUNT_INTERVAL_DAYS,
  MIN_CYCLE_COUNT_INTERVAL_DAYS,
} from '../cycle-count.constants';

export class UpsertCycleCountScheduleDto {
  @IsOptional()
  @IsUuidLoose()
  companyId?: string;

  @IsUuidLoose()
  warehouseId!: string;

  @IsInt()
  @Min(MIN_CYCLE_COUNT_INTERVAL_DAYS)
  @Max(MAX_CYCLE_COUNT_INTERVAL_DAYS)
  intervalDays!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  runHour?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(59)
  runMinute?: number;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsBoolean()
  includeZeroOnHand?: boolean;
}
