import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class ListOrderIntakeLogsQueryDto {
  @IsOptional()
  @IsIn(['api', 'client_form', 'client_import', 'admin_form', 'admin_import'])
  channel?: string;

  @IsOptional()
  @IsIn(['created', 'duplicate', 'refused', 'failed', 'aborted'])
  outcome?: string;

  @IsOptional()
  @IsUUID()
  companyId?: string;

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @IsOptional()
  @IsUUID()
  cursor?: string;

  @IsOptional()
  @IsString()
  limit?: string;
}
