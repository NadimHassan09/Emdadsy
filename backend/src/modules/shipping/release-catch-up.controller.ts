import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';

import { AuthGroup } from '../../common/auth/auth-groups';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { InternalAdminGuard } from '../../common/auth/internal-admin.guard';
import { Roles } from '../../common/auth/roles.decorator';
import { SuperAdminGuard } from '../../common/auth/super-admin.guard';
import { ApplyReleaseCatchUpDto } from './dto/release-catch-up.dto';
import { ReleaseCatchUpService } from './release-catch-up.service';

/**
 * Post-release carrier catch-up (2026-12-12). Run after `emdad-prod open` with the window start:
 * super_admin and wh_manager read the report; only super_admin applies (guard here, role again in the
 * service).
 */
@Controller('shipping/release-catch-up')
@Roles(AuthGroup.ADMIN)
export class ReleaseCatchUpController {
  constructor(private readonly catchUp: ReleaseCatchUpService) {}

  @Get()
  @UseGuards(InternalAdminGuard)
  report(@CurrentUser() user: AuthPrincipal, @Query('since') since?: string) {
    return this.catchUp.report(user, { since });
  }

  @Post('apply')
  @UseGuards(SuperAdminGuard)
  apply(@CurrentUser() user: AuthPrincipal, @Body() body: ApplyReleaseCatchUpDto) {
    return this.catchUp.apply(user, { since: body?.since, orderIds: body?.orderIds });
  }
}
