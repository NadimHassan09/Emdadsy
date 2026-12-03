import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { InternalAdminGuard } from '../../common/auth/internal-admin.guard';
import { ParseUuidLoosePipe } from '../../common/pipes/parse-uuid-loose.pipe';
import { CarrierEventsService } from './carrier-events.service';
import { ReviewCarrierEventDto, SetCarrierUpdatesDto } from './dto/carrier-events.dto';

/**
 * Milestone 6 (FIN-0199, FIN-0209): carrier events on the admin order page. Staff only; the
 * switch and the review are limited to super_admin and wh_manager in the service.
 */
@Controller('oms/orders')
@UseGuards(InternalAdminGuard)
export class CarrierEventsController {
  constructor(private readonly carrierEvents: CarrierEventsService) {}

  @Get(':id/carrier-events')
  list(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.carrierEvents.list(id, user);
  }

  @Post(':id/carrier-updates')
  setUpdates(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body: SetCarrierUpdatesDto,
  ) {
    return this.carrierEvents.setUpdates(id, user, body ?? {});
  }

  @Post(':id/carrier-events/:eventId/review')
  review(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Param('eventId', ParseUuidLoosePipe) eventId: string,
    @Body() body: ReviewCarrierEventDto,
  ) {
    return this.carrierEvents.review(id, eventId, user, body ?? {});
  }
}
