import { Module } from '@nestjs/common';

import { AuditModule } from '../../common/audit/audit.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { BillingModule } from '../billing/billing.module';
import { PdfModule } from '../../pdf/pdf.module';
import { ProductLabelService } from './product-label.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

@Module({
  imports: [AuditModule, RealtimeModule, BillingModule, PdfModule],
  controllers: [ProductsController],
  providers: [ProductsService, ProductLabelService],
  exports: [ProductsService],
})
export class ProductsModule {}
