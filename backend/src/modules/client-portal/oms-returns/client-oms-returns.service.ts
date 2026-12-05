import { Injectable } from '@nestjs/common';

import { clientAuthPrincipal } from '../../../common/auth/client-auth-principal';
import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { CreateOmsReturnDto } from '../../oms-returns/dto/oms-return.dto';
import {
  ListOmsReturnsQueryDto,
  OmsReturnsService,
} from '../../oms-returns/oms-returns.service';

/**
 * M1-05 (D-129, D-134): the client sees how many units came back good and damaged, never where the
 * damaged units went (quarantine or scrap is internal).
 */
export function hideInternalReceiptFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => hideInternalReceiptFields(v)) as unknown as T;
  if (!value || typeof value !== 'object') return value;
  const row = value as Record<string, unknown>;
  const out: Record<string, unknown> = { ...row };
  if (Array.isArray(row.lines)) {
    out.lines = row.lines.map((line) => {
      if (!line || typeof line !== 'object') return line;
      const { damagedDisposition: _internal, ...rest } = line as Record<string, unknown>;
      return rest;
    });
  }
  if (Array.isArray(row.items)) out.items = hideInternalReceiptFields(row.items);
  return out as T;
}

@Injectable()
export class ClientOmsReturnsService {
  constructor(private readonly omsReturns: OmsReturnsService) {}

  async list(client: ClientPrincipal, query: ListOmsReturnsQueryDto) {
    return hideInternalReceiptFields(
      await this.omsReturns.list(clientAuthPrincipal(client), {
        ...query,
        companyId: client.companyId,
      }),
    );
  }

  async findOne(client: ClientPrincipal, id: string) {
    return hideInternalReceiptFields(await this.omsReturns.findById(id, clientAuthPrincipal(client)));
  }

  async create(client: ClientPrincipal, dto: CreateOmsReturnDto) {
    return hideInternalReceiptFields(await this.omsReturns.create(clientAuthPrincipal(client), dto));
  }

  exportCsv(client: ClientPrincipal, query: ListOmsReturnsQueryDto) {
    return this.omsReturns.exportCsv(clientAuthPrincipal(client), {
      ...query,
      companyId: client.companyId,
    });
  }

  exportXlsx(client: ClientPrincipal, query: ListOmsReturnsQueryDto) {
    return this.omsReturns.exportXlsx(clientAuthPrincipal(client), {
      ...query,
      companyId: client.companyId,
    });
  }
}
