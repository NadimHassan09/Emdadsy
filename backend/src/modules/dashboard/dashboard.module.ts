import { Module } from '@nestjs/common';

import { PrismaModule } from '../../common/prisma/prisma.module';
import { BillingModule } from '../billing/billing.module';
import { SettlementsModule } from '../settlements/settlements.module';
import { BusinessDashboardService } from './business-dashboard.service';
import { DashboardController } from './dashboard.controller';
import { DashboardRealtimeService } from './dashboard-realtime.service';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [PrismaModule, BillingModule, SettlementsModule],
  controllers: [DashboardController],
  providers: [DashboardService, DashboardRealtimeService, BusinessDashboardService],
  exports: [DashboardService],
})
export class DashboardModule {}
