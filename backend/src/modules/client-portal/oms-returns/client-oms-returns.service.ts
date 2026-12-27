import { Injectable } from '@nestjs/common';

import { clientAuthPrincipal } from '../../../common/auth/client-auth-principal';
import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { CreateOmsReturnDto } from '../../oms-returns/dto/oms-return.dto';
import {
  ListOmsReturnsQueryDto,
  OmsReturnsService,
} from '../../oms-returns/oms-returns.service';
import { clientReturnView } from '../shared/client-return-view';

@Injectable()
export class ClientOmsReturnsService {
  constructor(private readonly omsReturns: OmsReturnsService) {}

  async list(client: ClientPrincipal, query: ListOmsReturnsQueryDto) {
    return clientReturnView(
      await this.omsReturns.list(clientAuthPrincipal(client), {
        ...query,
        companyId: client.companyId,
      }),
    );
  }

  async findOne(client: ClientPrincipal, id: string) {
    return clientReturnView(await this.omsReturns.findById(id, clientAuthPrincipal(client)));
  }

  async create(client: ClientPrincipal, dto: CreateOmsReturnDto) {
    return clientReturnView(await this.omsReturns.create(clientAuthPrincipal(client), dto));
  }

  exportCsv(client: ClientPrincipal, query: ListOmsReturnsQueryDto) {
    return this.omsReturns.exportCsv(
      clientAuthPrincipal(client),
      { ...query, companyId: client.companyId },
      clientReturnView,
    );
  }

  exportXlsx(client: ClientPrincipal, query: ListOmsReturnsQueryDto) {
    return this.omsReturns.exportXlsx(
      clientAuthPrincipal(client),
      { ...query, companyId: client.companyId },
      clientReturnView,
    );
  }
}
