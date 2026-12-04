import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { AuthGroup } from '../../common/auth/auth-groups';
import { InternalAdminGuard } from '../../common/auth/internal-admin.guard';
import { Roles } from '../../common/auth/roles.decorator';
import { ParseUuidLoosePipe } from '../../common/pipes/parse-uuid-loose.pipe';
import { CarrierEventsService } from './carrier-events.service';
import { ReviewCarrierEventDto, SetCarrierUpdatesDto } from './dto/carrier-events.dto';

/**
 * Milestone 6 (FIN-0199, FIN-0209): carrier events on the admin order page. Every staff user who can
 * open the order reads its events (M6 checklist row 10, D-098); the switch and the review are limited
 * to super_admin and wh_manager by the guard and again in the service.
 */
@Controller('oms/orders')
@Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
export class CarrierEventsController {
  constructor(private readonly carrierEvents: CarrierEventsService) {}

  @Get(':id/carrier-events')
  list(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.carrierEvents.list(id, user);
  }

  @Post(':id/carrier-updates')
  @UseGuards(InternalAdminGuard)
  setUpdates(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body: SetCarrierUpdatesDto,
  ) {
    return this.carrierEvents.setUpdates(id, user, body ?? {});
  }

  @Post(':id/carrier-events/:eventId/review')
  @UseGuards(InternalAdminGuard)
  review(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Param('eventId', ParseUuidLoosePipe) eventId: string,
    @Body() body: ReviewCarrierEventDto,
  ) {
    return this.carrierEvents.review(id, eventId, user, body ?? {});
  }
}
