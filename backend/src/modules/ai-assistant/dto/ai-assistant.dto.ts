import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class AssistantMessageDto {
  @IsOptional()
  @IsUUID('4')
  sessionId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  message!: string;

  @IsOptional()
  @IsIn(['en', 'ar'])
  language?: 'en' | 'ar';

  /**
   * The user's own last failed requests from the browser. Checked by `sanitizeClientErrors`
   * (page, API path, status, message, time only; a request body is refused).
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  recentErrors?: unknown[];
}

export class ConfirmAssistantReportDto {
  @IsOptional()
  @IsIn(['pdf', 'xlsx', 'csv'])
  outputFormat?: 'pdf' | 'xlsx' | 'csv';

  @IsOptional()
  @IsIn(['en', 'ar'])
  language?: 'en' | 'ar';
}
