import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Req,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { memoryStorage } from 'multer';

import { Public } from '../../../common/auth/public.decorator';
import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { ParseUuidLoosePipe } from '../../../common/pipes/parse-uuid-loose.pipe';
import {
  parseExportFormat,
  sendTabularExport,
} from '../../../common/utils/tabular-export.util';
import { ClientUser } from '../auth/client-user.decorator';
import { JwtClientAuthGuard } from '../auth/jwt-client-auth.guard';
import { ClientOmsExportService } from '../order-export/client-oms-export.service';
import { sendXlsxTemplateResponse } from '../order-import/import-template-xlsx';
import { OmsClientImportService } from '../order-import/oms-client-import.service';
import { ClientOmsOrdersService } from './client-oms-orders.service';
import {
  BulkCancelClientOmsOrdersDto,
  ClientCancelReasonDto,
  BulkConfirmClientOmsOrdersDto,
  ClientOmsOrdersExportDto,
} from './dto/bulk-confirm-client-oms-orders.dto';
import { CreateClientOmsOrderDto } from './dto/create-client-oms-order.dto';
import { UpdateClientOmsOrderDto } from './dto/update-client-oms-order.dto';
import { ClientCodReportQueryDto } from './dto/client-cod-report-query.dto';
import { ClientOmsStatusSummaryQueryDto } from './dto/client-oms-status-summary-query.dto';
import { ListClientOmsOrdersQueryDto } from './dto/list-client-oms-orders-query.dto';
import { markIntakeProcessed } from '../../order-intake-log/order-intake-log.middleware';

@Public()
@UseGuards(JwtClientAuthGuard)
@Controller('client/oms')
export class ClientOmsOrdersController {
  constructor(
    private readonly oms: ClientOmsOrdersService,
    private readonly importSvc: OmsClientImportService,
    private readonly exportSvc: ClientOmsExportService,
  ) {}

  @Get('orders')
  list(@ClientUser() client: ClientPrincipal, @Query() query: ListClientOmsOrdersQueryDto) {
    return this.oms.list(client, query);
  }

  /** Must be registered before `orders/:id` so "nav-counts" is not parsed as an id. */
  @Get('orders/nav-counts')
  statusNavCounts(
    @ClientUser() client: ClientPrincipal,
    @Query() query: ListClientOmsOrdersQueryDto,
  ) {
    return this.oms.statusNavCounts(client, query);
  }

  /** Must be registered before `orders/:id` so "status-summary" is not parsed as an id. */
  @Get('orders/status-summary')
  statusSummary(
    @ClientUser() client: ClientPrincipal,
    @Query() query: ClientOmsStatusSummaryQueryDto,
  ) {
    return this.oms.statusSummary(client, query);
  }

  /** M2-04: always the Excel template, listing this trader's own products. */
  @Get('orders/import/template')
  @Header('Cache-Control', 'no-store')
  async importTemplate(@ClientUser() client: ClientPrincipal, @Res() res: Response) {
    await sendXlsxTemplateResponse(res, () => this.importSvc.getImportTemplateXlsx(client.companyId));
  }

  /** M2-04: check the file first; nothing is created. Called again after each pick. */
  @Post('orders/import/preview')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async previewImport(
    @ClientUser() client: ClientPrincipal,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('choices') choices?: string,
  ) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Excel file is required.');
    }
    return this.importSvc.previewFile(client, file.buffer, file.originalname, choices);
  }

  @Post('orders/import')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async importOrders(
    @ClientUser() client: ClientPrincipal,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('choices') choices?: string,
  ) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Excel file is required.');
    }
    return this.importSvc.importFile(client, file.buffer, file.originalname, choices);
  }

  @Post('orders')
  create(@ClientUser() client: ClientPrincipal, @Body() dto: CreateClientOmsOrderDto, @Req() req: Request) {
    markIntakeProcessed(req.res, dto); // D-149
    return this.oms.create(client, dto);
  }

  @Post('orders/confirm-bulk')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  confirmBulk(
    @ClientUser() client: ClientPrincipal,
    @Body() dto: BulkConfirmClientOmsOrdersDto,
  ) {
    return this.oms.confirmBulk(client, dto.ids);
  }

  @Post('orders/cancel-bulk')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  cancelBulk(
    @ClientUser() client: ClientPrincipal,
    @Body() dto: BulkCancelClientOmsOrdersDto,
  ) {
    return this.oms.cancelBulk(client, dto.ids, dto.reason);
  }

  @Get('orders/export/columns')
  exportColumns() {
    return this.exportSvc.columns();
  }

  @Post('orders/export')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async exportOrders(
    @ClientUser() client: ClientPrincipal,
    @Body() dto: ClientOmsOrdersExportDto,
    @Res() res: Response,
  ) {
    if (dto.format === 'xlsx') {
      const result = await this.exportSvc.exportXlsx(client, dto);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.setHeader('X-Export-Row-Count', String(result.rowCount));
      res.setHeader('X-Export-Truncated', result.truncated ? 'true' : 'false');
      return res.send(result.buffer);
    }
    const result = await this.exportSvc.exportCsv(client, dto);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('X-Export-Row-Count', String(result.rowCount));
    res.setHeader('X-Export-Truncated', result.truncated ? 'true' : 'false');
    return res.send(result.body);
  }

  @Patch('orders/:id')
  update(
    @ClientUser() client: ClientPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: UpdateClientOmsOrderDto,
  ) {
    return this.oms.updateEditable(client, id, dto);
  }

  @Post('orders/:id/confirm')
  confirm(@ClientUser() client: ClientPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.oms.confirm(client, id);
  }

  @Post('orders/:id/cancel')
  cancel(
    @ClientUser() client: ClientPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: ClientCancelReasonDto = {},
  ) {
    return this.oms.cancel(client, id, dto?.reason);
  }

  @Post('orders/:id/cancel-revert')
  cancelRevert(
    @ClientUser() client: ClientPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: ClientCancelReasonDto = {},
  ) {
    return this.oms.revertCancel(client, id, dto?.reason);
  }

  @Get('orders/:id')
  findOne(@ClientUser() client: ClientPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.oms.findOne(client, id);
  }

  @Get('orders/:id/timeline')
  timeline(@ClientUser() client: ClientPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.oms.timeline(client, id);
  }

  /** Full carrier tracking history (not OMS milestones). Provider name omitted. `saved=1`: stored steps only (D-156). */
  @Get('orders/:id/shipping-movement')
  shippingMovement(
    @ClientUser() client: ClientPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Query('saved') saved?: string,
  ) {
    return this.oms.getShippingMovement(client, id, { savedOnly: saved === '1' });
  }

  @Get('cod-report/export')
  @Header('Cache-Control', 'no-store')
  async exportCodReport(
    @ClientUser() client: ClientPrincipal,
    @Query() query: ClientCodReportQueryDto,
    @Res() res: Response,
  ) {
    const result = await this.oms.exportCodReport(
      client,
      query,
      parseExportFormat(query.format),
    );
    return sendTabularExport(res, result);
  }

  @Get('cod-report')
  codReport(@ClientUser() client: ClientPrincipal, @Query() query: ClientCodReportQueryDto) {
    return this.oms.codReport(client, query);
  }
}
