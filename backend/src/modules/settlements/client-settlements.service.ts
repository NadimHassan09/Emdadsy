import { Injectable, NotFoundException } from '@nestjs/common';

import { ClientPrincipal } from '../../common/auth/client-principal.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { isVisibleToClient, toClientSettlement, toClientSettlementListItem } from './client-settlement.mapper';
import { SettlementsService } from './settlements.service';

const CLIENT_STATUSES = ['issued', 'settled', 'cancelled'] as const;

/** The client portal's view of its own settlements: never drafts, never carrier or internal data. */
@Injectable()
export class ClientSettlementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settlements: SettlementsService,
  ) {}

  async list(client: ClientPrincipal) {
    const rows = await this.prisma.settlement.findMany({
      where: { companyId: client.companyId, status: { in: [...CLIENT_STATUSES] } },
      orderBy: [{ issuedAt: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        number: true,
        status: true,
        summary: true,
        reference: true,
        issuedAt: true,
        settledAt: true,
        cancelledAt: true,
      },
    });
    return rows.map((r) => toClientSettlementListItem({ ...r, currency: 'USD', summary: r.summary as Record<string, unknown> }));
  }

  async get(client: ClientPrincipal, id: string) {
    const detail = await this.settlements.detailForClient(client.companyId, id);
    if (!detail || !isVisibleToClient(detail.status)) throw new NotFoundException('Settlement not found.');
    return toClientSettlement(detail as unknown as Record<string, unknown>);
  }
}
