import { Module, forwardRef } from '@nestjs/common';

import { AuditModule } from '../../common/audit/audit.module';
import { InventoryModule } from '../inventory/inventory.module';
import { OmsModule } from '../oms/oms.module';
import { ShippingModule } from '../shipping/shipping.module';
import { WarehouseWorkflowModule } from '../warehouse-workflow/warehouse-workflow.module';
import { BillingModule } from '../billing/billing.module';
import { ClientPortalModule } from '../client-portal/client-portal.module';
import { OutboundController } from './outbound.controller';
import { OutboundBulkService } from './outbound-bulk.service';
import { OutboundOrderEditService } from './outbound-order-edit.service';
import { OutboundOrdersCsvService } from './outbound-orders-csv.service';
import { OutboundService } from './outbound.service';

@Module({
  imports: [
    InventoryModule,
    forwardRef(() => WarehouseWorkflowModule),
    AuditModule,
    BillingModule,
    forwardRef(() => OmsModule),
    forwardRef(() => ShippingModule),
    forwardRef(() => ClientPortalModule),
  ],
  controllers: [OutboundController],
  providers: [OutboundService, OutboundOrderEditService, OutboundBulkService, OutboundOrdersCsvService],
  exports: [OutboundService],
})
export class OutboundModule {}
