import { Controller, Get, Param, UseGuards } from '@nestjs/common';

import { ClientPrincipal } from '../../common/auth/client-principal.types';
import { Public } from '../../common/auth/public.decorator';
import { ParseUuidLoosePipe } from '../../common/pipes/parse-uuid-loose.pipe';
import { ClientUser } from '../client-portal/auth/client-user.decorator';
import { JwtClientAuthGuard } from '../client-portal/auth/jwt-client-auth.guard';
import { ClientSettlementsService } from './client-settlements.service';

/** Client portal: the signed-in client's own issued, settled and cancelled settlements. */
@Public()
@UseGuards(JwtClientAuthGuard)
@Controller('client/settlements')
export class ClientSettlementsController {
  constructor(private readonly settlements: ClientSettlementsService) {}

  @Get()
  list(@ClientUser() client: ClientPrincipal) {
    return this.settlements.list(client);
  }

  @Get(':id')
  get(@ClientUser() client: ClientPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.settlements.get(client, id);
  }
}
