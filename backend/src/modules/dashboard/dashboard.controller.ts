import { Controller, Get, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { DashboardQueryDto } from './dto/dashboard-query.dto';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  /** Open inbound/outbound orders grouped for dashboard charts. */
  @Get('open-orders-charts')
  openOrdersCharts(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: DashboardQueryDto,
  ) {
    return this.dashboard.openOrdersCharts(user, query);
  }

  @Get('overview')
  overview(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: DashboardQueryDto,
  ) {
    return this.dashboard.overview(user, query);
  }
}
