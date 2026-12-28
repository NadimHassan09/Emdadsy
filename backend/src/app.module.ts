import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { FixedRoleAreaGuard } from './common/auth/fixed-role-area.guard';
import { ReadOnlyRoleGuard } from './common/auth/read-only-role.guard';
import { MoneyFieldsInterceptor } from './common/interceptors/money-fields.interceptor';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { throttleLimitFromEnv } from './common/throttle/throttle-limit';

import { LifecycleModule } from './common/lifecycle/lifecycle.module';
import { CronLeaderModule } from './common/cron/cron-leader.module';
import { validateEnv } from './common/config/env.validation';
import { CompanyAccessModule } from './common/company-access/company-access.module';
import { CryptoModule } from './common/crypto/crypto.module';
import { PrismaModule } from './common/prisma/prisma.module';
import { RedisModule } from './common/redis/redis.module';
import { SecurityModule } from './common/security/security.module';
import { AdjustmentsModule } from './modules/adjustments/adjustments.module';
import { CycleCountModule } from './modules/cycle-count/cycle-count.module';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module';
import { OrderIntakeLogModule } from './modules/order-intake-log/order-intake-log.module';
import { BackupsModule } from './modules/backups/backups.module';
import { AuthModule } from './modules/auth/auth.module';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { ClientPortalModule } from './modules/client-portal/client-portal.module';
import { BillingModule } from './modules/billing/billing.module';
import { CompaniesModule } from './modules/companies/companies.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { InboundModule } from './modules/inbound/inbound.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { LocationsModule } from './modules/locations/locations.module';
import { ObservabilityModule } from './modules/observability/observability.module';
import { OutboundModule } from './modules/outbound/outbound.module';
import { ReturnsModule } from './modules/returns/returns.module';
import { ProductsModule } from './modules/products/products.module';
import { UsersModule } from './modules/users/users.module';
import { WarehousesModule } from './modules/warehouses/warehouses.module';
import { WarehouseWorkflowModule } from './modules/warehouse-workflow/warehouse-workflow.module';
import { MoneyModule } from './modules/money/money.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { AiProvidersModule } from './modules/ai-providers/ai-providers.module';
import { AiAssistantModule } from './modules/ai-assistant/ai-assistant.module';
import { AiReportsModule } from './modules/ai-reports/ai-reports.module';
import { FormsModule } from './modules/forms/forms.module';
import { FinalContractsModule } from './modules/final-contracts/final-contracts.module';
import { OmsModule } from './modules/oms/oms.module';
import { CodModule } from './modules/cod/cod.module';
import { FinanceModule } from './modules/finance/finance.module';
import { SettlementsModule } from './modules/settlements/settlements.module';
import { OmsReturnsModule } from './modules/oms-returns/oms-returns.module';
import { SettingsModule } from './modules/settings/settings.module';
import { ShippingModule } from './modules/shipping/shipping.module';
import { PdfModule } from './pdf/pdf.module';
import { FinancialModule } from './modules/financial/financial.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      cache: true,
      expandVariables: true,
    }),
    LifecycleModule,
    CronLeaderModule,
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot({
      throttlers: [
        {
          ttl: 60_000,
          // 120 unless THROTTLE_LIMIT is set (only the e2e stack sets it); see throttle-limit.ts.
          limit: throttleLimitFromEnv(process.env.THROTTLE_LIMIT),
        },
      ],
    }),
    CompanyAccessModule,
    CryptoModule,
    SecurityModule,
    AuthModule,
    PrismaModule,
    RedisModule,
    NotificationsModule,
    CompaniesModule,
    BillingModule,
    DashboardModule,
    ClientPortalModule,
    UsersModule,
    ProductsModule,
    WarehousesModule,
    LocationsModule,
    InventoryModule,
    ObservabilityModule,
    InboundModule,
    OutboundModule,
    ReturnsModule,
    AdjustmentsModule,
    CycleCountModule,
    AuditLogsModule,
    OrderIntakeLogModule,
    BackupsModule,
    WarehouseWorkflowModule,
    RealtimeModule,
    AiProvidersModule,
    AiReportsModule,
    AiAssistantModule,
    FormsModule,
    FinalContractsModule,
    OmsModule,
    CodModule,
    FinanceModule,
    SettlementsModule,
    OmsReturnsModule,
    MoneyModule,
    ShippingModule,
    SettingsModule,
    PdfModule,
    FinancialModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: ReadOnlyRoleGuard },
    // M1-06 (D-136): fixed roles read only their area; money-hidden roles get no money field or export.
    { provide: APP_GUARD, useClass: FixedRoleAreaGuard },
    { provide: APP_INTERCEPTOR, useClass: MoneyFieldsInterceptor },
  ],
})
export class AppModule {}
