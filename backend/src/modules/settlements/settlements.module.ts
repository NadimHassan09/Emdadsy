import { Module } from '@nestjs/common';

import { CompanyAccessModule } from '../../common/company-access/company-access.module';
import { SettlementsEnabledGuard } from '../../common/finance/go-live-switch';
import { ClientFinanceFeaturesController, ClientSettlementsController } from './client-settlements.controller';
import { NoEligibilitySource, SETTLEMENT_ELIGIBILITY_SOURCE } from './eligibility-source';
import { FinanceFeaturesController, SettlementsController } from './settlements.controller';
import { SettlementsService } from './settlements.service';

/**
 * Milestone 10 part A: settlements behind the go-live switch (FIN-0212).
 * Part B replaces the eligibility source with Milestone 9 eligibility (FIN-0094).
 */
@Module({
  imports: [CompanyAccessModule],
  controllers: [FinanceFeaturesController, SettlementsController, ClientSettlementsController, ClientFinanceFeaturesController],
  providers: [
    SettlementsService,
    SettlementsEnabledGuard,
    { provide: SETTLEMENT_ELIGIBILITY_SOURCE, useClass: NoEligibilitySource },
  ],
  exports: [SettlementsService],
})
export class SettlementsModule {}
