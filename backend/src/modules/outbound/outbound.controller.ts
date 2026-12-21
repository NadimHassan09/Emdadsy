import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  GoneException,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { memoryStorage } from 'multer';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { InternalAdminGuard } from '../../common/auth/internal-admin.guard';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { ParseUuidLoosePipe } from '../../common/pipes/parse-uuid-loose.pipe';
import { CreateOutboundOrderDto } from './dto/create-outbound.dto';
import { ConfirmOutboundBodyDto } from './dto/confirm-outbound-body.dto';
import { ListOutboundQueryDto } from './dto/list-outbound-query.dto';
import { OutboundOrdersExportDto } from './dto/outbound-orders-export.dto';
import { UpdateOutboundPlanDto } from './dto/update-outbound-plan.dto';
import { UpdateShippingDetailsDto } from './dto/update-shipping-details.dto';
import { SendShippingDetailsDto } from './dto/send-shipping-details.dto';
import {
  BulkOutboundIdsDto,
  BulkProcessOutboundDto,
  BulkShippingDetailsDto,
} from './dto/bulk-outbound.dto';
import { OutboundBulkService } from './outbound-bulk.service';
import { OutboundOrdersCsvService } from './outbound-orders-csv.service';
import { EditOutboundOrderDto } from './dto/edit-outbound-order.dto';
import { OutboundOrderEditService } from './outbound-order-edit.service';
import { OutboundService } from './outbound.service';
import { sendImportTemplateResponse } from '../client-portal/order-import/import-template-xlsx';
import { OutboundClientImportService } from '../client-portal/order-import/outbound-client-import.service';

@Controller('outbound-orders')
export class OutboundController {
  constructor(
    private readonly outbound: OutboundService,
    private readonly orderEdit: OutboundOrderEditService,
    private readonly bulkOutbound: OutboundBulkService,
    private readonly csv: OutboundOrdersCsvService,
    private readonly clientImport: OutboundClientImportService,
  ) {}

  @Post()
  create(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateOutboundOrderDto) {
    return this.outbound.create(user, dto);
  }

  @Post('quick-directed')
  quickDirected() {
    throw new GoneException('Quick directed outbound is no longer available.');
  }

  @Get()
  list(@CurrentUser() user: AuthPrincipal, @Query() query: ListOutboundQueryDto) {
    return this.outbound.list(user, query);
  }

  /** Filtered CSV export — same filters as GET /outbound-orders (must be before :id). */
  @Get('export')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async exportOrders(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: ListOutboundQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.csv.exportCsv(user, query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('X-Export-Row-Count', String(result.rowCount));
    res.setHeader('X-Export-Truncated', result.truncated ? 'true' : 'false');
    return result.body;
  }

  @Get('export/columns')
  exportColumns() {
    return this.csv.columns();
  }

  @Post('export')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async exportOrdersPost(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: OutboundOrdersExportDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { columnIds, arabicHeaders, ids, format, ...query } = dto;
    if (format === 'xlsx') {
      const result = await this.csv.exportXlsx(user, query, { columnIds, arabicHeaders, ids });
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.setHeader('X-Export-Row-Count', String(result.rowCount));
      res.setHeader('X-Export-Truncated', result.truncated ? 'true' : 'false');
      return res.send(result.buffer);
    }
    const result = await this.csv.exportCsv(user, query, { columnIds, arabicHeaders, ids });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('X-Export-Row-Count', String(result.rowCount));
    res.setHeader('X-Export-Truncated', result.truncated ? 'true' : 'false');
    return result.body;
  }

  @Get('import/template')
  @Header('Cache-Control', 'no-store')
  async importTemplate(
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ) {
    await sendImportTemplateResponse(
      res,
      format,
      () => this.clientImport.getImportTemplate(),
      () => this.clientImport.getImportTemplateXlsx(),
    );
  }

  @Post('import/validate')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async validateImport() {
    throw new BadRequestException(
      'Client-format import validates on upload. Use POST /outbound-orders/import with companyId.',
    );
  }

  @Post('import')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async importOrders(
    @CurrentUser() user: AuthPrincipal,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('companyId') companyId?: string,
  ) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('CSV file is required.');
    }
    if (!companyId?.trim()) {
      throw new BadRequestException('companyId is required.');
    }
    const summary = await this.clientImport.importFileForCompany(
      user,
      companyId.trim(),
      file.buffer,
      file.originalname,
    );
    return {
      ...summary,
      imported: summary.created,
      failed: summary.invalid,
      skippedDuplicates: summary.duplicate,
      createdOrderNumbers: summary.createdOrderNumbers,
      errors: summary.errors.map((e) => ({
        rowNumber: e.rowNumber,
        externalReference: e.orderNumber,
        reason: e.error,
      })),
    };
  }

  // ─── Bulk stage actions (OMS Orders bulk workflow) — must stay before :id routes ───

  @Post('bulk/process')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  bulkProcess(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkProcessOutboundDto) {
    return this.bulkOutbound.processBulk(user, dto.items);
  }

  @Post('bulk/complete-picking')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  bulkCompletePicking(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkOutboundIdsDto) {
    return this.bulkOutbound.completePickingBulk(user, dto.ids);
  }

  @Post('bulk/complete-packing')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  bulkCompletePacking(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkOutboundIdsDto) {
    return this.bulkOutbound.completePackingBulk(user, dto.ids);
  }

  @Post('bulk/complete-dispatch')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  bulkCompleteDispatch(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkOutboundIdsDto) {
    return this.bulkOutbound.completeDispatchBulk(user, dto.ids);
  }

  @Post('bulk/complete-shipping-details')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  bulkCompleteShippingDetails(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: BulkOutboundIdsDto,
  ) {
    return this.bulkOutbound.completeShippingDetailsBulk(user, dto.ids);
  }

  /** Per-order prefill + readiness for the Complete Shipping Details bulk modal. */
  @Post('bulk/shipping-details/preview')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  bulkShippingDetailsPreview(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: BulkOutboundIdsDto,
  ) {
    return this.bulkOutbound.shippingDetailsPreview(user, dto.ids);
  }

  @Post('bulk/shipping-details')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  bulkShippingDetails(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: BulkShippingDetailsDto,
  ) {
    return this.bulkOutbound.shippingDetailsBulk(user, dto.items);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.outbound.findById(id, user);
  }

  /** D-151: what the edit window needs besides the order itself. */
  @Get(':id/edit-context')
  editContext(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.orderEdit.editContext(user, id);
  }

  /** D-151: staff edit the order in any status. */
  @Patch(':id')
  edit(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body: EditOutboundOrderDto,
  ) {
    return this.orderEdit.edit(user, id, body);
  }

  @Patch(':id/plan')
  updatePlan(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body: UpdateOutboundPlanDto,
  ) {
    return this.outbound.updatePlan(user, id, body);
  }

  @Post(':id/approve')
  approve(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.outbound.approveAdmin(user, id);
  }

  @Post(':id/complete-picking')
  completePicking(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.outbound.completePickingAdmin(user, id);
  }

  @Post(':id/complete-packing')
  completePacking(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.outbound.completePackingAdmin(user, id);
  }

  @Post(':id/select-shipping-method')
  selectShippingMethod(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body: UpdateShippingDetailsDto & { shippingMethod: string },
  ) {
    return this.outbound.selectShippingMethodAdmin(user, id, body);
  }

  @Patch(':id/shipping-details')
  saveShippingDetails(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body: UpdateShippingDetailsDto,
  ) {
    return this.outbound.saveShippingDetails(user, id, body);
  }

  @Post(':id/shipping-details/send')
  sendShippingDetails(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body: SendShippingDetailsDto,
  ) {
    return this.outbound.sendShippingDetails(user, id, body);
  }

  @Post(':id/complete-shipping-details')
  completeShippingDetails(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.outbound.completeShippingDetailsAdmin(user, id);
  }

  @Post(':id/complete-dispatch')
  completeDispatch(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.outbound.completeDispatchAdmin(user, id);
  }

  /** @deprecated Prefer stage endpoints; advances exactly one Admin stage. */
  @Post(':id/execute-admin')
  executeAdmin(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.outbound.executeAdmin(user, id);
  }

  @Post(':id/confirm')
  confirm(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body: ConfirmOutboundBodyDto,
  ) {
    return this.outbound.confirmAndDeduct(user, id, body);
  }

  @Post(':id/cancel')
  cancel(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.outbound.cancel(id, user);
  }

  @Delete(':id')
  @UseGuards(InternalAdminGuard)
  remove(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.outbound.remove(id, user);
  }
}
