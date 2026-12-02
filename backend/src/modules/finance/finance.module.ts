import { Module } from '@nestjs/common';

import { CompanyAccessModule } from '../../common/company-access/company-access.module';
import { MissingValuesController } from './missing-values/missing-values.controller';
import { MissingValuesService } from './missing-values/missing-values.service';

/** Finance rebuild (docs/finance): shared finance building blocks. */
@Module({
  imports: [CompanyAccessModule],
  controllers: [MissingValuesController],
  providers: [MissingValuesService],
  exports: [MissingValuesService],
})
export class FinanceModule {}
