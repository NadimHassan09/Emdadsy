import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Req,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { memoryStorage } from 'multer';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { InternalAdminGuard } from '../../common/auth/internal-admin.guard';
import { ParseUuidLoosePipe } from '../../common/pipes/parse-uuid-loose.pipe';
import { ConfirmReturnReceiptDto } from './dto/confirm-return-receipt.dto';
import {
  AdjustShippingFeeBulkDto,
  AdjustShippingFeeDto,
} from './dto/adjust-shipping-fee.dto';
import { AdjustCarrierCostDto } from './dto/adjust-carrier-cost.dto';
import {
  AllocateOmsOrderDto,
  ApproveOmsOrderDto,
  ChangeOmsCarrierDto,
  CreateOmsOrderDto,
  RejectOmsOrderDto,
  RevertOmsDeliveryDto,
  UpdateOmsOrderDto,
} from './dto/oms-order.dto';
import { OmsDashboardService } from './oms-dashboard.service';
import { OmsOrdersCsvService } from './oms-orders-csv.service';
import { OmsOrdersService } from './oms-orders.service';
import { OmsOrderDeletionService } from './oms-order-deletion.service';
import { OmsBulkService } from './oms-bulk.service';
import { BulkApproveOmsOrdersDto } from './dto/bulk-approve-oms-orders.dto';
import { BulkRecordFailedAttemptDto, RecordFailedAttemptDto } from './dto/oms-failed-attempt.dto';
import { AddMovementEntryDto, MarkFollowedUpDto } from './dto/oms-movement-entry.dto';
import {
  BulkCancelOmsOrdersDto,
  CancelOmsOrderDto,
  CancelShipmentHandledDto,
  RestoreCancelledStockDto,
  RevertCancelOmsOrderDto,
} from './dto/oms-cancellation.dto';
import { ListOmsOrdersQueryDto } from './dto/list-oms-orders-query.dto';
import { OmsDashboardOrderSummaryQueryDto } from './dto/oms-dashboard-order-summary-query.dto';
import { OmsOrdersExportDto } from './dto/oms-orders-export.dto';
import { ExportWaybillsDto } from './dto/export-waybills.dto';
import { OmsWaybillService } from './oms-waybill.service';
import { OmsInstructionPdfService } from './oms-instruction-pdf.service';
import { sendXlsxTemplateResponse } from '../client-portal/order-import/import-template-xlsx';
import { OmsClientImportService } from '../client-portal/order-import/oms-client-import.service';
import { OmsShippingScanService } from './oms-shipping-scan.service';
import { ScanShippingTransitionDto } from './dto/scan-shipping-transition.dto';
import { InboundTraceabilityService } from './inbound-traceability.service';
import { markIntakeProcessed } from '../order-intake-log/order-intake-log.middleware';

@Controller('oms')
export class OmsController {
  constructor(
    private readonly orders: OmsOrdersService,
    private readonly bulk: OmsBulkService,
    private readonly dashboard: OmsDashboardService,
    private readonly csv: OmsOrdersCsvService,
    private readonly clientImport: OmsClientImportService,
    private readonly waybillService: OmsWaybillService,
    private readonly instructionPdf: OmsInstructionPdfService,
    private readonly shippingScan: OmsShippingScanService,
    private readonly traceability: InboundTraceabilityService,
    private readonly deletion: OmsOrderDeletionService,
  ) {}

  @Get('dashboard')
  dashboardSummary(
    @CurrentUser() user: AuthPrincipal,
    @Query('companyId') companyId?: string,
  ) {
    return this.dashboard.summary(user, companyId);
  }

  /** Must be registered before any `dashboard/:id`-style routes. */
  @Get('dashboard/order-summary')
  orderSummary(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: OmsDashboardOrderSummaryQueryDto,
  ) {
    return this.dashboard.orderSummary(user, query);
  }

  @Get('orders')
  list(@CurrentUser() user: AuthPrincipal, @Query() query: ListOmsOrdersQueryDto) {
    // M1-03 (D-135): the staff list carries the "needs follow-up" flag.
    return this.orders.listForStaff(user, query);
  }

  /** Status-card and operational-stage counts. Must stay ahead of orders/:id. */
  @Get('orders/nav-counts')
  statusNavCounts(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: ListOmsOrdersQueryDto,
  ) {
    return this.orders.statusNavCounts(user, query);
  }

  /** Filtered CSV export — same filters as GET /oms/orders (must be before :id). */
  @Get('orders/export')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async exportOrders(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: ListOmsOrdersQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.csv.exportCsv(user, query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('X-Export-Row-Count', String(result.rowCount));
    res.setHeader('X-Export-Truncated', result.truncated ? 'true' : 'false');
    return result.body;
  }

  @Get('orders/export/columns')
  exportColumns() {
    return this.csv.columns();
  }

  /** Preferred export path — column picker + optional selected ids. */
  @Post('orders/export')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async exportOrdersPost(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: OmsOrdersExportDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { columnIds, arabicHeaders, ids, format = 'csv', ...query } = dto;
    if (format === 'xlsx') {
      const result = await this.csv.exportXlsx(user, query, { columnIds, arabicHeaders, ids });
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.setHeader('X-Export-Row-Count', String(result.rowCount));
      res.setHeader('X-Export-Truncated', result.truncated ? 'true' : 'false');
      // a bare Buffer is JSON-serialised by Nest ({"type":"Buffer","data":[…]}) and the downloaded .xlsx is corrupt
      return new StreamableFile(result.buffer);
    }
    const result = await this.csv.exportCsv(user, query, { columnIds, arabicHeaders, ids });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('X-Export-Row-Count', String(result.rowCount));
    res.setHeader('X-Export-Truncated', result.truncated ? 'true' : 'false');
    return result.body;
  }

  /** M2-04: the client company's Excel template (their products in the SKU list). */
  @Get('orders/import/template')
  @Header('Cache-Control', 'no-store')
  async importTemplate(
    @CurrentUser() user: AuthPrincipal,
    @Query('companyId') companyId: string | undefined,
    @Res() res: Response,
  ) {
    if (!companyId?.trim()) {
      throw new BadRequestException('Pick the client company first: companyId is required.');
    }
    await sendXlsxTemplateResponse(res, () =>
      this.clientImport.getImportTemplateXlsxFor(user, companyId.trim()),
    );
  }

  @Post('orders/import/validate')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async validateImport() {
    throw new BadRequestException(
      'Client-format import validates on upload. Use POST /oms/orders/import with companyId.',
    );
  }

  /** M2-04: check a client's file first; nothing is created. Called again after each pick. */
  @Post('orders/import/preview')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async previewImport(
    @CurrentUser() user: AuthPrincipal,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('companyId') companyId?: string,
    @Body('choices') choices?: string,
  ) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Excel file is required.');
    }
    if (!companyId?.trim()) {
      throw new BadRequestException('companyId is required.');
    }
    return this.clientImport.previewFileForCompany(
      user,
      companyId.trim(),
      file.buffer,
      file.originalname,
      choices,
    );
  }

  @Post('orders/import')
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
    @Body('choices') choices?: string,
  ) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Excel file is required.');
    }
    if (!companyId?.trim()) {
      throw new BadRequestException('companyId is required.');
    }
    const summary = await this.clientImport.importFileForCompany(
      user,
      companyId.trim(),
      file.buffer,
      file.originalname,
      choices,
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
        field: e.field ?? null,
        reason: e.error,
      })),
    };
  }

  @Post('orders')
  create(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateOmsOrderDto, @Req() req: Request) {
    markIntakeProcessed(req.res, dto); // D-149
    return this.orders.create(user, dto);
  }

  /** QR confirm ready-to-ship / physical handover. Must stay before `orders/:id`. */
  @Post('orders/scan-shipping-transition')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  scanShippingTransition(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: ScanShippingTransitionDto,
  ) {
    return this.shippingScan.apply(user, dto.code, dto.action);
  }

  /** Bulk approve — must stay declared before the `orders/:id` routes. */
  @Post('orders/approve-bulk')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  approveBulk(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkApproveOmsOrdersDto) {
    return this.bulk.approveBulk(user, dto.ids);
  }

  /** Bulk confirm — must stay declared before the `orders/:id` routes. */
  @Post('orders/confirm-bulk')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  confirmBulk(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkApproveOmsOrdersDto) {
    return this.bulk.confirmBulk(user, dto.ids);
  }

  /** Bulk cancel — must stay declared before the `orders/:id` routes. */
  @Post('orders/cancel-bulk')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  cancelBulk(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkCancelOmsOrdersDto) {
    return this.bulk.cancelBulk(user, dto.ids, dto.reason);
  }

  /** FIN-0188: cancelled orders with a live carrier shipment (declared before `orders/:id`). */
  @Get('orders/cancelled-live-shipments')
  cancelledLiveShipments(@CurrentUser() user: AuthPrincipal) {
    return this.orders.listCancelledLiveShipments(user);
  }

  /** Bulk cancel shipments */
  @Post('orders/cancel-shipments-bulk')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  cancelShipmentsBulk(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkApproveOmsOrdersDto) {
    return this.orders.cancelShipmentsBulk(dto.ids, user);
  }

  /** Bulk delivered */
  @Post('orders/delivered-bulk')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  deliveredBulk(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkApproveOmsOrdersDto) {
    return this.bulk.deliveredBulk(user, dto.ids);
  }

  /** Bulk "record failed attempt" (M1-01, D-127): a movement entry per order, no status change. */
  @Post('orders/failed-delivery-bulk')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  failedDeliveryBulk(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkRecordFailedAttemptDto) {
    return this.bulk.failedDeliveryBulk(user, dto.ids, dto.comment);
  }

  /** Bulk returned */
  @Post('orders/returned-bulk')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  returnedBulk(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkApproveOmsOrdersDto) {
    return this.bulk.returnedBulk(user, dto.ids);
  }

  /** Bulk manual shipping fee adjustment — must stay declared before the `orders/:id` routes. */
  @Post('orders/adjust-shipping-fee-bulk')
  @UseGuards(InternalAdminGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  adjustShippingFeeBulk(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: AdjustShippingFeeBulkDto,
  ) {
    return this.bulk.adjustShippingFeeBulk(user, dto);
  }

  @Post('orders/waybills/export-excel')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async exportWaybillsExcel(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: ExportWaybillsDto,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.waybillService.exportWaybillsExcel(dto.orderIds, user);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('Content-Length', result.buffer.byteLength.toString());
    res.setHeader('X-Export-Row-Count', String(result.count));
    res.end(result.buffer);
  }

  @Post('orders/waybills/pdf')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async downloadWaybillsPdf(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: ExportWaybillsDto,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.waybillService.generateCombinedWaybillPdf(dto.orderIds, user);
    OmsWaybillService.labelPdfHeaders(result, (name, value) => res.setHeader(name, value));
    res.end(result.buffer);
  }

  /** Client 2026-12-16: which orders can print a waybill now (no PDF made); checked every few seconds. */
  @Post('orders/waybills/readiness')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async waybillReadiness(@CurrentUser() user: AuthPrincipal, @Body() dto: ExportWaybillsDto) {
    return { items: await this.waybillService.waybillReadiness(dto.orderIds, user) };
  }

  @Post('orders/instructions/pdf')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async downloadInstructionsPdf(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: BulkApproveOmsOrdersDto,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, filename } = await this.instructionPdf.downloadCombined(user, dto.ids);
    this.sendDownload(res, buffer, filename, 'application/pdf');
  }

  @Post('orders/instructions/zip')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async downloadInstructionsZip(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: BulkApproveOmsOrdersDto,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, filename } = await this.instructionPdf.downloadZip(user, dto.ids);
    this.sendDownload(res, buffer, filename, 'application/zip');
  }

  @Get('orders/:id')
  findOne(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    // M1-03 (D-135): the staff order page carries the "needs follow-up" flag.
    return this.orders.findByIdForStaff(id, user);
  }

  @Get('orders/:id/traceability')
  getTraceability(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.traceability.getTraceabilityForOrder(id, user);
  }

  /** Owner 2026-12-11: before saving a product change on a picked order, where to take / put back stock. */
  @Post('orders/:id/lines/stock-preview')
  previewLineStock(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: UpdateOmsOrderDto,
  ) {
    return this.orders.previewPickedLineStock(id, user, dto.lines);
  }

  /** D-151: where the order's stock, money and shipment are, for the edit window. */
  @Get('orders/:id/edit-context')
  editContext(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.orders.editContext(id, user);
  }

  @Patch('orders/:id')
  update(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: UpdateOmsOrderDto,
  ) {
    // Field updates only — status is never accepted on PATCH (see UpdateOmsOrderDto).
    return this.orders.update(id, user, dto);
  }

  /** FIN-0189: what would block a permanent deletion (shown in the confirmation dialog). */
  @Get('orders/:id/delete-check')
  deleteCheck(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.deletion.check(id, user);
  }

  /** FIN-0189..0191: permanent deletion of a cancelled order (super_admin, wh_manager; reason required). */
  @Delete('orders/:id')
  delete(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body?: { reason?: string },
  ) {
    return this.deletion.deletePermanently(id, user, body?.reason);
  }

  @Post('orders/:id/confirm')
  confirm(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.orders.confirm(id, user, { strict: true });
  }

  @Post('orders/:id/approve')
  approve(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: ApproveOmsOrderDto,
  ) {
    return this.orders.approve(id, user, dto, { strict: true });
  }

  /** Single order manual shipping fee adjustment. */
  @Post('orders/:id/adjust-shipping-fee')
  @UseGuards(InternalAdminGuard)
  adjustShippingFee(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: AdjustShippingFeeDto,
  ) {
    return this.orders.adjustShippingFee(user, id, dto, { mode: 'single' });
  }

  /** Manual override of internal carrier cost (USD). Does not notify the carrier. */
  @Post('orders/:id/adjust-carrier-cost')
  @UseGuards(InternalAdminGuard)
  adjustCarrierCost(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: AdjustCarrierCostDto,
  ) {
    return this.orders.adjustCarrierCost(user, id, dto);
  }

  @Post('orders/:id/reject')
  reject(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: RejectOmsOrderDto,
  ) {
    return this.orders.reject(id, user, dto);
  }

  @Post('orders/:id/cancel')
  cancel(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: CancelOmsOrderDto = {},
  ) {
    return this.orders.cancel(id, user, {
      strict: true,
      reason: dto?.reason,
      alsoCancelAtCarrier: dto?.alsoCancelAtCarrier === true,
    });
  }

  /** FIN-0196: the cancellation records of the order. */
  @Get('orders/:id/cancellations')
  cancellations(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.orders.cancellations(id, user);
  }

  /** D-091 "Goods are back" (super_admin, wh_manager). */
  @Post('orders/:id/cancellation/restore-stock')
  restoreCancelledStock(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: RestoreCancelledStockDto = {},
  ) {
    return this.orders.restoreCancelledStock(id, user, dto?.locations);
  }

  /** FIN-0188 "Mark shipment handled" (super_admin, wh_manager). */
  @Post('orders/:id/cancellation/shipment-handled')
  cancelShipmentHandled(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: CancelShipmentHandledDto,
  ) {
    return this.orders.markCancelShipmentHandled(id, user, dto.note);
  }

  /** D-095: what a revert would restore, or its blockers. */
  @Get('orders/:id/cancel-revert/preview')
  cancelRevertPreview(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.orders.revertCancelPreview(id, user);
  }

  @Post('orders/:id/cancel-shipment')
  cancelShipment(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body?: { reason?: string; force?: boolean },
  ) {
    return this.orders.cancelShipment(id, user, body?.reason, body?.force);
  }

  /** M1-07 (D-131): change the carrier before the carrier has the parcel (409 with the reason after handover). */
  @Post('orders/:id/change-carrier')
  changeCarrier(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: ChangeOmsCarrierDto,
  ) {
    return this.orders.changeCarrier(id, user, dto);
  }

  @Post('orders/:id/cancel-revert')
  cancelRevert(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: RevertCancelOmsOrderDto = {},
  ) {
    return this.orders.revertCancel(id, user, { reason: dto?.reason });
  }

  /** M1-01 (D-127): records a failed attempt as a movement entry; the order status never changes. */
  @Post('orders/:id/failed-delivery')
  failedDelivery(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: RecordFailedAttemptDto = {},
  ) {
    return this.orders.markFailedDelivery(id, user, dto?.comment);
  }

  /** M1-03 (D-135): "Mark followed up" clears the open "needs follow-up" flag (audited). No status change. */
  @Post('orders/:id/follow-up/mark-followed-up')
  markFollowedUp(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: MarkFollowedUpDto,
  ) {
    return this.orders.markFollowedUp(id, user, dto?.note ?? null);
  }

  /**
   * M1-01b (D-127): adds a staff entry (one of the built-in labels + an optional internal comment) to the
   * shipment-movement log. Allowed only after the order left the warehouse. The status never changes.
   */
  @Post('orders/:id/movement-entries')
  addMovementEntry(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: AddMovementEntryDto,
  ) {
    return this.orders.addMovementEntry(id, user, dto);
  }

  /**
   * Owner 2026-12-11: removes a staff movement entry added by mistake (hidden from everyone, kept for the
   * audit trail). Same guards as adding one. Carrier events cannot be removed. The status never changes.
   * A POST, not a DELETE: the order delete stays the only DELETE of this API (FIN-0191).
   */
  @Post('orders/:id/movement-entries/:entryId/remove')
  removeMovementEntry(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Param('entryId', ParseUuidLoosePipe) entryId: string,
  ) {
    return this.orders.removeMovementEntry(id, user, entryId);
  }

  @Post('orders/:id/complete')
  complete(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.orders.markCompleted(id, user);
  }

  @Post('orders/:id/allocate')
  allocate(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: AllocateOmsOrderDto,
  ) {
    return this.orders.allocate(id, user, dto);
  }

  @Post('orders/:id/release-allocation')
  releaseAllocation(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.orders.releaseAllocation(id, user);
  }

  @Post('orders/:id/out-for-delivery')
  outForDelivery(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    // Deprecated: prefer WMS sync → shipped. Kept for compatibility.
    return this.orders.markOutForDelivery(id, user);
  }

  @Post('orders/:id/external-fulfillment')
  recordExternalFulfillment(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.orders.recordExternalFulfillment(id, user);
  }

  @Post('orders/:id/delivered')
  delivered(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.orders.markDelivered(id, user);
  }

  @Post('orders/:id/delivery-revert')
  deliveryRevert(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: RevertOmsDeliveryDto,
  ) {
    return this.orders.revertDelivery(id, user, dto);
  }

  /** M1-05 (D-134): optional receipt form (good quantity per line); no body = today's full receipt. */
  @Post('orders/:id/confirm-return-receipt')
  confirmReturnReceipt(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: ConfirmReturnReceiptDto,
  ) {
    return this.orders.confirmReturnReceipt(id, user, dto);
  }

  @Post('orders/:id/undo-confirmed-return')
  undoConfirmedReturn(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.orders.undoConfirmedReturn(id, user);
  }

  @Post('orders/:id/rollback-return')
  rollbackReturn(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body?: { targetStatus?: 'out_for_delivery' | 'ready_to_ship' },
  ) {
    return this.orders.rollbackReturn(id, user, body);
  }

  @Post('orders/:id/returned')
  returned(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.orders.markReturned(id, user);
  }

  @Post('orders/:id/cod/collect')
  collectCod(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.orders.collectCod(id, user);
  }

  @Post('orders/:id/cod/settle')
  settleCod(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.orders.settleCod(id, user);
  }

  @Get('orders/:id/timeline')
  timeline(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.orders.staffTimeline(id, user);
  }

  @Get('orders/:id/shipping-movement')
  shippingMovement(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.orders.getShippingMovement(id, user);
  }

  @Get('orders/:id/instructions/pdf')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async downloadOrderInstructionsPdf(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, filename } = await this.instructionPdf.downloadOne(user, id);
    this.sendDownload(res, buffer, filename, 'application/pdf');
  }

  @Get('orders/:id/waybill')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate')
  getWaybill(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.waybillService.getWaybillData(id, user);
  }

  @Get('orders/:id/waybill/pdf')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate')
  @Header('Pragma', 'no-cache')
  async downloadWaybillPdf(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, filename } = await this.waybillService.generateWaybillPdf(id, user);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.byteLength.toString());
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.end(buffer);
  }

  private sendDownload(res: Response, buffer: Buffer, filename: string, contentType: string): void {
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.byteLength.toString());
    res.end(buffer);
  }
}
