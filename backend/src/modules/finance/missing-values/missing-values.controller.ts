import { Body, Controller, Get, Post, Query } from '@nestjs/common';

import { CurrentUser } from '../../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../../common/auth/current-user.types';
import { FinanceAccess } from '../../../common/auth/finance-level.guard';
import { BulkCorrectMissingValuesDto, ListMissingValuesQueryDto } from './missing-values.dto';
import { MissingValuesService } from './missing-values.service';

/** FIN-0009: the admin "Needs attention" list of missing financial values. */
@Controller('finance/missing-values')
export class MissingValuesController {
  constructor(private readonly missing: MissingValuesService) {}

  @Get()
  @FinanceAccess('write')
  list(@CurrentUser() user: AuthPrincipal, @Query() query: ListMissingValuesQueryDto) {
    return this.missing.list(user, query);
  }

  @Get('fields')
  @FinanceAccess('write')
  fields() {
    return this.missing.fields();
  }

  @Post('bulk-correct')
  @FinanceAccess('write')
  bulkCorrect(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkCorrectMissingValuesDto) {
    return this.missing.bulkCorrect(user, dto);
  }
}
