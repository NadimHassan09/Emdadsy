import { Controller, Get, NotFoundException, Param, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';

import { Public } from '../../../common/auth/public.decorator';
import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import {
  parseExportFormat,
  sendTabularExport,
} from '../../../common/utils/tabular-export.util';
import { ClientUser } from '../auth/client-user.decorator';
import { JwtClientAuthGuard } from '../auth/jwt-client-auth.guard';
import { ClientBillingService } from './client-billing.service';
import { BillingOnDemandService } from '../../billing/on-demand/billing-on-demand.service';
import { isClientVisibleInvoice, toClientBreakdown } from './client-finance-allowlist';

/**
 * Client portal billing — read-only, always scoped to the signed-in client's company.
 * `GET /api/client/billing/*`
 */
@Public()
@UseGuards(JwtClientAuthGuard)
@Controller('client/billing')
export class ClientBillingController {
  constructor(
    private readonly billing: ClientBillingService,
    private readonly onDemand: BillingOnDemandService,
  ) {}

  @Get('access')
  access(@ClientUser() client: ClientPrincipal) {
    return this.billing.getAccess(client);
  }

  @Get('summary')
  summary(@ClientUser() client: ClientPrincipal) {
    return this.billing.getSummary(client);
  }

  @Get('invoices')
  listInvoices(
    @ClientUser() client: ClientPrincipal,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('status') status?: string,
  ) {
    const parsedLimit = limit != null ? Number(limit) : undefined;
    const parsedOffset = offset != null ? Number(offset) : undefined;
    if (parsedLimit != null || parsedOffset != null || status) {
      return this.billing.listInvoicesPage(client, {
        limit: Number.isFinite(parsedLimit) ? parsedLimit! : 50,
        offset: Number.isFinite(parsedOffset) ? parsedOffset! : 0,
        status,
      });
    }
    return this.billing.listInvoices(client);
  }

  @Get('invoices/export')
  async exportInvoices(
    @ClientUser() client: ClientPrincipal,
    @Res() res: Response,
    @Query('status') status?: string,
    @Query('format') format?: string,
  ) {
    const result = await this.billing.exportInvoices(
      client,
      status,
      parseExportFormat(format),
    );
    return sendTabularExport(res, result);
  }

  /** Order counts, statuses and fees for the client's own invoice. External carrier costs are never included. */
  @Get('invoices/:id/breakdown')
  async invoiceBreakdown(@ClientUser() client: ClientPrincipal, @Param('id') id: string) {
    const breakdown = await this.onDemand.breakdown({ companyId: client.companyId }, id, 'client');
    // FIN-0003: drafts are hidden and only allow-listed fields reach the client.
    if (!isClientVisibleInvoice(breakdown.status)) throw new NotFoundException('Invoice not found.');
    return toClientBreakdown(breakdown as never);
  }

  @Get('invoices/:id')
  getInvoice(@ClientUser() client: ClientPrincipal, @Param('id') id: string) {
    return this.billing.getInvoice(client, id);
  }
}
