import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CodRecordStatus } from '@prisma/client';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { FinanceAccess } from '../../common/auth/finance-level.guard';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { ParseUuidLoosePipe } from '../../common/pipes/parse-uuid-loose.pipe';
import { parseExportFormat } from '../../common/utils/tabular-export.util';
import { CodRecordsService } from './cod-records.service';
import { codExportContentDisposition } from './cod-export.util';
import {
  CodRecordsExportDto,
  CreateCodAdjustmentDto,
  SetCodAmountDto,
  ZeroCodAfterDeliveryDto,
  ListCodRecordsQueryDto,
  SetCodStatusByScanDto,
  UpdateCodStatusDto,
} from './dto/cod.dto';

@Controller('cod')
export class CodController {
  constructor(private readonly cod: CodRecordsService) {}

  @Get('records')
  @FinanceAccess('cod-read')
  list(@CurrentUser() user: AuthPrincipal, @Query() query: ListCodRecordsQueryDto) {
    return this.cod.list(user, query);
  }

  /** M2-09: read-only — what a scanned waybill points at, before the employee confirms the list. */
  @Get('lookup-by-scan')
  @FinanceAccess('cod-read')
  @Header('Cache-Control', 'no-store')
  lookupByScan(@CurrentUser() user: AuthPrincipal, @Query('code') code: string) {
    return this.cod.lookupByScan(user, code ?? '');
  }

  @Post('status-by-scan')
  @FinanceAccess('cod-status')
  setStatusByScan(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: SetCodStatusByScanDto,
  ) {
    return this.cod.setStatusByScan(user, dto.code, dto.status as CodRecordStatus);
  }

  /** FIN-0210: one count per COD status for the current filters. Before `records/:id`. */
  @Get('records/status-counts')
  @FinanceAccess('cod-read')
  @Header('Cache-Control', 'no-store')
  statusCounts(@CurrentUser() user: AuthPrincipal, @Query() query: ListCodRecordsQueryDto) {
    return this.cod.statusCounts(user, query);
  }

  @Get('records/export')
  @FinanceAccess('cod-read')
  @Header('Cache-Control', 'no-store')
  async exportRecords(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: ListCodRecordsQueryDto,
    @Res() res: Response,
  ) {
    await sendCodExport(this.cod, user, query, res);
  }

  /** Owner 2026-12-07: same export with the ticked rows (`ids`) in the body. */
  @Post('records/export')
  @HttpCode(200)
  @FinanceAccess('cod-read')
  @Header('Cache-Control', 'no-store')
  async exportRecordsPost(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CodRecordsExportDto,
    @Res() res: Response,
  ) {
    await sendCodExport(this.cod, user, dto, res);
  }

  @Get('records/export.pdf')
  @FinanceAccess('cod-read')
  @Header('Cache-Control', 'no-store')
  async exportRecordsPdf(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: ListCodRecordsQueryDto,
    @Res() res: Response,
  ) {
    await sendCodPdf(this.cod, user, query, res);
  }

  @Post('records/export.pdf')
  @HttpCode(200)
  @FinanceAccess('cod-read')
  @Header('Cache-Control', 'no-store')
  async exportRecordsPdfPost(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CodRecordsExportDto,
    @Res() res: Response,
  ) {
    await sendCodPdf(this.cod, user, dto, res);
  }

  @Get('records/:id')
  @FinanceAccess('cod-read')
  findOne(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.cod.findById(id, user);
  }

  @Get('by-order/:omsOrderId')
  @FinanceAccess('cod-read')
  byOrder(
    @CurrentUser() user: AuthPrincipal,
    @Param('omsOrderId', ParseUuidLoosePipe) omsOrderId: string,
  ) {
    return this.cod.findByOmsOrder(omsOrderId, user);
  }

  @Post('orders/:omsOrderId/retry')
  @FinanceAccess('write')
  retry(
    @CurrentUser() user: AuthPrincipal,
    @Param('omsOrderId', ParseUuidLoosePipe) omsOrderId: string,
  ) {
    return this.cod.retryGeneration(omsOrderId, user);
  }

  @Patch('records/:id/status')
  @FinanceAccess('cod-status')
  setStatus(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: UpdateCodStatusDto,
  ) {
    return this.cod.setStatus(id, user, dto.status as CodRecordStatus);
  }

  /** D-146: set the COD of this record's order (0 allowed) or take broken units off it, with a reason. */
  @Post('records/:id/set-amount')
  @FinanceAccess('cod-status')
  setAmount(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: SetCodAmountDto,
  ) {
    return this.cod.setAmount(id, user, dto);
  }

  /** D-146: the same for an order, also before its COD record exists (OMS edit form). */
  @Post('orders/:omsOrderId/set-amount')
  @FinanceAccess('cod-status')
  setOrderAmount(
    @CurrentUser() user: AuthPrincipal,
    @Param('omsOrderId', ParseUuidLoosePipe) omsOrderId: string,
    @Body() dto: SetCodAmountDto,
  ) {
    return this.cod.setOrderCodAmount(omsOrderId, user, dto);
  }

  /** D-142: a delivered order's product was broken: COD to 0, order stays Delivered (owner, admins, staff). */
  @Post('records/:id/zero-after-delivery')
  @FinanceAccess('cod-status')
  zeroAfterDelivery(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: ZeroCodAfterDeliveryDto,
  ) {
    return this.cod.zeroAfterDelivery(id, user, dto);
  }

  @Post('records/:id/adjustments')
  @FinanceAccess('write')
  adjust(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: CreateCodAdjustmentDto,
  ) {
    return this.cod.addManualAdjustment(id, user, dto);
  }
}

/** Writes a COD export (GET or POST with ticked ids) to the response. Not a route: kept off the controller. */
async function sendCodExport(cod: CodRecordsService, user: AuthPrincipal, query: CodRecordsExportDto, res: Response) {
  if (parseExportFormat(query.format) === 'csv') {
    const csv = await cod.exportCsv(user, query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', codExportContentDisposition(csv.filename));
    res.send(csv.body);
    return;
  }
  const { buffer, filename } = await cod.exportXlsx(user, query);
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.setHeader('Content-Disposition', codExportContentDisposition(filename));
  res.send(buffer);
}

async function sendCodPdf(cod: CodRecordsService, user: AuthPrincipal, query: CodRecordsExportDto, res: Response) {
  const { buffer, filename } = await cod.exportPdf(user, query);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', codExportContentDisposition(filename));
  res.send(buffer);
}
