import { Module } from '@nestjs/common';

import { CompanyAccessModule } from '../../common/company-access/company-access.module';
import { EligibilityController } from './eligibility/eligibility.controller';
import { EligibilityService } from './eligibility/eligibility.service';
import { MissingValuesController } from './missing-values/missing-values.controller';
import { MissingValuesService } from './missing-values/missing-values.service';

/** Finance rebuild (docs/finance): shared finance building blocks. */
@Module({
  imports: [CompanyAccessModule],
  controllers: [MissingValuesController, EligibilityController],
  providers: [MissingValuesService, EligibilityService],
  exports: [MissingValuesService, EligibilityService],
})
export class FinanceModule {}
