import { IsISO8601, IsOptional, IsUUID } from 'class-validator';

export class EligibilityPreviewQueryDto {
  @IsUUID()
  companyId!: string;

  /** Period start (inclusive), ISO date or date-time. */
  @IsOptional()
  @IsISO8601()
  from?: string;

  /** Period end (exclusive), ISO date or date-time. */
  @IsOptional()
  @IsISO8601()
  to?: string;
}
