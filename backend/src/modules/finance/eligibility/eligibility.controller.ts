import { Controller, Get, Query } from '@nestjs/common';

import { CurrentUser } from '../../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../../common/auth/current-user.types';
import { FinanceAccess } from '../../../common/auth/finance-level.guard';
import { EligibilityPreviewQueryDto } from './eligibility.dto';
import { EligibilityService } from './eligibility.service';

/** Milestone 9: admin "Eligible items" preview per client (read only). */
@Controller('finance/eligibility')
export class EligibilityController {
  constructor(private readonly eligibility: EligibilityService) {}

  @Get()
  @FinanceAccess('read')
  preview(@CurrentUser() user: AuthPrincipal, @Query() query: EligibilityPreviewQueryDto) {
    return this.eligibility.preview(user, query);
  }
}
