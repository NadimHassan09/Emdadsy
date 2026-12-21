import { Module, forwardRef } from '@nestjs/common';

import { AuditModule } from '../../common/audit/audit.module';
import { CompanyAccessModule } from '../../common/company-access/company-access.module';
import { ClientPortalModule } from '../client-portal/client-portal.module';
import { OutboundModule } from '../outbound/outbound.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { CodModule } from '../cod/cod.module';
import { ShippingModule } from '../shipping/shipping.module';
import { PdfModule } from '../../pdf/pdf.module';
import { BillingModule } from '../billing/billing.module';
import { OmsReturnsModule } from '../oms-returns/oms-returns.module';
import { OmsController } from './oms.controller';
import { OmsBulkService } from './oms-bulk.service';
import { OmsDashboardService } from './oms-dashboard.service';
import { OmsOrderEventsService } from './oms-order-events.service';
import { OmsOrdersCsvService } from './oms-orders-csv.service';
import { OmsPickedLineEditService } from './oms-picked-line-edit.service';
import { OmsOrdersService } from './oms-orders.service';
import { OmsOrderDeletionService } from './oms-order-deletion.service';
import { OmsOutboundSyncService } from './oms-outbound-sync.service';
import { OmsSalesChannelService } from './sales-channels/oms-sales-channel.service';
import { OmsWebhooksController } from './sales-channels/oms-webhooks.controller';
import { OrderAllocationService } from './order-allocation.service';
import { OmsWaybillService } from './oms-waybill.service';
import { OmsShippingScanService } from './oms-shipping-scan.service';
import { OmsInstructionPdfService } from './oms-instruction-pdf.service';
import { OmsBatchController } from './oms-batch.controller';
import { OmsBatchService } from './oms-batch.service';
import { InboundTraceabilityService } from './inbound-traceability.service';
import { OmsCancellationService } from './oms-cancellation.service';
import { InventoryModule } from '../inventory/inventory.module';

@Module({
  imports: [
    AuditModule,
    CompanyAccessModule,
    InventoryModule,
    RealtimeModule,
    PdfModule,
    forwardRef(() => OutboundModule),
    forwardRef(() => CodModule),
    forwardRef(() => ShippingModule),
    forwardRef(() => ClientPortalModule),
    forwardRef(() => BillingModule),
    forwardRef(() => OmsReturnsModule),
  ],
  controllers: [OmsController, OmsBatchController, OmsWebhooksController],
  providers: [
    OrderAllocationService,
    OmsOrderEventsService,
    OmsOutboundSyncService,
    OmsOrdersService,
    OmsPickedLineEditService,
    OmsOrderDeletionService,
    OmsBulkService,
    OmsOrdersCsvService,
    OmsDashboardService,
    OmsSalesChannelService,
    OmsWaybillService,
    OmsShippingScanService,
    OmsInstructionPdfService,
    OmsBatchService,
    InboundTraceabilityService,
    OmsCancellationService,
  ],
  exports: [
    OrderAllocationService,
    OmsOrderEventsService,
    OmsOutboundSyncService,
    OmsOrdersService,
    OmsPickedLineEditService,
    OmsWaybillService,
    InboundTraceabilityService,
    OmsCancellationService,
  ],
})
export class OmsModule {}
