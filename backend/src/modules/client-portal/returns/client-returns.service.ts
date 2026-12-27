import { Injectable } from '@nestjs/common';

import { clientAuthPrincipal } from '../../../common/auth/client-auth-principal';
import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { CreateReturnOrderDto } from '../../returns/dto/create-return-order.dto';
import { ListReturnOrdersQueryDto } from '../../returns/dto/list-return-orders-query.dto';
import { ReturnsService } from '../../returns/returns.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { withTenantRls } from '../../../common/prisma/tenant-rls';
import { clientSafeText, scrubInternalKeys } from '../shared/client-payload-scrub';

@Injectable()
export class ClientReturnsService {
  constructor(
    private readonly returns: ReturnsService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Owner rule: the client never learns of the carrier. A warehouse return made from an order's return copies its
   * reason; when the carrier reported that return, the reason is the courier's own text, so the note is hidden.
   */
  private async clientView<T extends { id: string; notes?: string | null }>(client: ClientPrincipal, rows: T[]): Promise<T[]> {
    const linked = rows.length
      ? await withTenantRls(this.prisma, clientAuthPrincipal(client), (tx) =>
          tx.omsReturn.findMany({
            where: { companyId: client.companyId, warehouseReturnId: { in: rows.map((r) => r.id) } },
            select: { warehouseReturnId: true, carrierAwb: true, carrierReturnCreatedAt: true },
          }),
        )
      : [];
    const byReturn = new Map(linked.map((l) => [l.warehouseReturnId, l]));
    return rows.map((row) => {
      const source = byReturn.get(row.id);
      const notes = source?.carrierReturnCreatedAt ? null : clientSafeText(row.notes, source?.carrierAwb);
      return { ...scrubInternalKeys(row), notes };
    });
  }

  async list(client: ClientPrincipal, query: ListReturnOrdersQueryDto) {
    const page = await this.returns.list(clientAuthPrincipal(client), {
      ...query,
      companyId: client.companyId,
    });
    return { ...page, items: await this.clientView(client, page.items) };
  }

  async findOne(client: ClientPrincipal, id: string) {
    const [row] = await this.clientView(client, [await this.returns.findById(id, clientAuthPrincipal(client))]);
    return row;
  }

  getOutboundQuota(client: ClientPrincipal, outboundId: string) {
    return this.returns.getOutboundReturnQuota(clientAuthPrincipal(client), outboundId);
  }

  async create(client: ClientPrincipal, dto: CreateReturnOrderDto) {
    const created = await this.returns.create(clientAuthPrincipal(client), {
      ...dto,
      companyId: client.companyId,
    });
    return scrubInternalKeys(created);
  }
}
