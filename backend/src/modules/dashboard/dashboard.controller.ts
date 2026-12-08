import { Controller, Get, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { BusinessDashboardService } from './business-dashboard.service';
import { BusinessDashboardQueryDto } from './dto/business-dashboard-query.dto';
import { DashboardQueryDto } from './dto/dashboard-query.dto';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly businessDashboard: BusinessDashboardService,
  ) {}

  /** Owner 2026-12-08: the single admin dashboard (orders and money; money only for finance readers). */
  @Get('business')
  business(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: BusinessDashboardQueryDto,
  ) {
    return this.businessDashboard.business(user, query);
  }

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
