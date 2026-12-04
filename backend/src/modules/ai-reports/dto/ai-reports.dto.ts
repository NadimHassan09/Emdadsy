import {
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

import {
  SUPPORTED_REPORT_FORMATS,
  type ReportOutputFormat,
} from '../builtin-reports.catalog';

export class GenerateBuiltinReportDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  builtinKey!: string;

  @IsIn(SUPPORTED_REPORT_FORMATS)
  outputFormat!: ReportOutputFormat;

  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @IsOptional()
  @IsUUID('4')
  warehouseId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  dateFrom?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  dateTo?: string;

  @IsOptional()
  @IsIn(['en', 'ar'])
  language?: 'en' | 'ar';
}

export class GenerateTemplateReportDto {
  @IsUUID('4')
  templateId!: string;

  @IsIn(SUPPORTED_REPORT_FORMATS)
  outputFormat!: ReportOutputFormat;

  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @IsOptional()
  @IsUUID('4')
  warehouseId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  dateFrom?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  dateTo?: string;

  @IsOptional()
  @IsIn(['en', 'ar'])
  language?: 'en' | 'ar';
}

export class GenerateCustomChatReportDto {
  @IsUUID('4')
  sessionId!: string;

  @IsIn(SUPPORTED_REPORT_FORMATS)
  outputFormat!: ReportOutputFormat;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsIn(['en', 'ar'])
  language?: 'en' | 'ar';
}

export class CreateReportTemplateDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsString()
  @MinLength(5)
  @MaxLength(4000)
  instructions!: string;

  @IsObject()
  querySpec!: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  defaultFilters?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  @IsIn(SUPPORTED_REPORT_FORMATS, { each: true })
  supportedFormats?: ReportOutputFormat[];

  @IsOptional()
  @IsIn(SUPPORTED_REPORT_FORMATS)
  preferredFormat?: ReportOutputFormat;

  @IsOptional()
  @IsUUID('4')
  companyId?: string;
}

export class UpdateReportTemplateDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(4000)
  instructions?: string;

  @IsOptional()
  @IsObject()
  querySpec?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  defaultFilters?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  @IsIn(SUPPORTED_REPORT_FORMATS, { each: true })
  supportedFormats?: ReportOutputFormat[];

  @IsOptional()
  @IsIn(SUPPORTED_REPORT_FORMATS)
  preferredFormat?: ReportOutputFormat;
}

export class SaveTemplateFromChatDto {
  @IsUUID('4')
  sessionId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsIn(SUPPORTED_REPORT_FORMATS)
  preferredFormat?: ReportOutputFormat;
}

export class SendChatMessageDto {
  @IsOptional()
  @IsUUID('4')
  sessionId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  message!: string;

  @IsOptional()
  @IsIn(SUPPORTED_REPORT_FORMATS)
  preferredFormat?: ReportOutputFormat;

  @IsOptional()
  @IsIn(['en', 'ar'])
  language?: 'en' | 'ar';
}

export class UpdateChatFormatDto {
  @IsIn(SUPPORTED_REPORT_FORMATS)
  preferredFormat!: ReportOutputFormat;
}
