import { Module } from '@nestjs/common';

import { CompanyAccessModule } from '../../common/company-access/company-access.module';
import { EligibilityController } from './eligibility/eligibility.controller';
import { EligibilityService } from './eligibility/eligibility.service';
import { Milestone9EligibilitySource } from './eligibility/settlement-eligibility.source';
import { MissingValuesController } from './missing-values/missing-values.controller';
import { MissingValuesService } from './missing-values/missing-values.service';

/** Finance rebuild (docs/finance): shared finance building blocks. */
@Module({
  imports: [CompanyAccessModule],
  controllers: [MissingValuesController, EligibilityController],
  providers: [MissingValuesService, EligibilityService, Milestone9EligibilitySource],
  // Milestone 10 part B: SettlementsModule provides SETTLEMENT_ELIGIBILITY_SOURCE with Milestone9EligibilitySource.
  exports: [MissingValuesService, EligibilityService, Milestone9EligibilitySource],
})
export class FinanceModule {}
