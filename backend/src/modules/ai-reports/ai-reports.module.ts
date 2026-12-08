import { Module } from '@nestjs/common';

import { AuditModule } from '../../common/audit/audit.module';
import { CompanyAccessModule } from '../../common/company-access/company-access.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { PdfModule } from '../../pdf/pdf.module';
import { AiProvidersModule } from '../ai-providers/ai-providers.module';
import { AiReportChatService } from './ai-report-chat.service';
import { AiReportTemplatesService } from './ai-report-templates.service';
import { AiReportsController } from './ai-reports.controller';
import { AiReportsService } from './ai-reports.service';
import { ReportChartRendererService } from './report-chart-renderer.service';
import { ReportFileBuilderService } from './report-file-builder.service';
import { ReportingQueryService } from './reporting-query/reporting-query.service';
import { SttService } from './stt/stt.service';

@Module({
  imports: [PrismaModule, AuditModule, CompanyAccessModule, PdfModule, AiProvidersModule],
  controllers: [AiReportsController],
  providers: [
    ReportingQueryService,
    ReportChartRendererService,
    ReportFileBuilderService,
    AiReportTemplatesService,
    AiReportChatService,
    SttService,
    AiReportsService,
  ],
  exports: [
    ReportingQueryService,
    AiReportsService,
    AiReportTemplatesService,
    ReportChartRendererService,
    ReportFileBuilderService,
  ],
})
export class AiReportsModule {}
