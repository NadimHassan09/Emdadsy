import { Module } from '@nestjs/common';

import { CompanyAccessModule } from '../../common/company-access/company-access.module';
import { Milestone9EligibilitySource } from '../finance/eligibility/settlement-eligibility.source';
import { PdfModule } from '../../pdf/pdf.module';
import { FinanceModule } from '../finance/finance.module';
import { SettlementsEnabledGuard } from '../../common/finance/go-live-switch';
import { ClientFinanceFeaturesController, ClientSettlementsController } from './client-settlements.controller';
import { SettlementClientPdfService } from './settlement-client-pdf';
import { SETTLEMENT_ELIGIBILITY_SOURCE } from './eligibility-source';
import { FinanceFeaturesController, SettlementsController } from './settlements.controller';
import { SettlementsService } from './settlements.service';

/**
 * Milestone 10: settlements behind the go-live switch (FIN-0212). Part B (FIN-0094, D-107): the
 * eligibility source is Milestone 9 eligibility (fixed prices from the Milestone 8 fee snapshots).
 */
@Module({
  imports: [CompanyAccessModule, FinanceModule, PdfModule],
  controllers: [FinanceFeaturesController, SettlementsController, ClientSettlementsController, ClientFinanceFeaturesController],
  providers: [
    SettlementsService,
    SettlementClientPdfService,
    SettlementsEnabledGuard,
    { provide: SETTLEMENT_ELIGIBILITY_SOURCE, useExisting: Milestone9EligibilitySource },
  ],
  exports: [SettlementsService],
})
export class SettlementsModule {}
