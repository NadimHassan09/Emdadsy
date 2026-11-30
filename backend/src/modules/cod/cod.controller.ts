import { Body, Controller, Get, Header, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CodRecordStatus } from '@prisma/client';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { ParseUuidLoosePipe } from '../../common/pipes/parse-uuid-loose.pipe';
import { parseExportFormat } from '../../common/utils/tabular-export.util';
import { CodRecordsService } from './cod-records.service';
import { codExportContentDisposition } from './cod-export.util';
import {
  BulkCodStatusDto,
  CorrectCodAmountDto,
  CreateCodAdjustmentDto,
  ListCodRecordsQueryDto,
  SetCodStatusByScanDto,
  UpdateCodStatusDto,
} from './dto/cod.dto';

@Controller('cod')
export class CodController {
  constructor(private readonly cod: CodRecordsService) {}

  @Get('records')
  list(@CurrentUser() user: AuthPrincipal, @Query() query: ListCodRecordsQueryDto) {
    return this.cod.list(user, query);
  }

  @Post('status-by-scan')
  setStatusByScan(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: SetCodStatusByScanDto,
  ) {
    return this.cod.setStatusByScan(user, dto.code, dto.status as CodRecordStatus);
  }

  @Get('records/export')
  @Header('Cache-Control', 'no-store')
  async exportRecords(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: ListCodRecordsQueryDto,
    @Res() res: Response,
  ) {
    if (parseExportFormat(query.format) === 'csv') {
      const csv = await this.cod.exportCsv(user, query);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', codExportContentDisposition(csv.filename));
      res.send(csv.body);
      return;
    }
    const { buffer, filename } = await this.cod.exportXlsx(user, query);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', codExportContentDisposition(filename));
    res.send(buffer);
  }

  @Get('records/export.pdf')
  @Header('Cache-Control', 'no-store')
  async exportRecordsPdf(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: ListCodRecordsQueryDto,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.cod.exportPdf(user, query);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', codExportContentDisposition(filename));
    res.send(buffer);
  }

  @Get('records/:id')
  findOne(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.cod.findById(id, user);
  }

  @Get('by-order/:omsOrderId')
  byOrder(
    @CurrentUser() user: AuthPrincipal,
    @Param('omsOrderId', ParseUuidLoosePipe) omsOrderId: string,
  ) {
    return this.cod.findByOmsOrder(omsOrderId, user);
  }

  @Post('orders/:omsOrderId/retry')
  retry(
    @CurrentUser() user: AuthPrincipal,
    @Param('omsOrderId', ParseUuidLoosePipe) omsOrderId: string,
  ) {
    return this.cod.retryGeneration(omsOrderId, user);
  }

  @Patch('records/:id/status')
  setStatus(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: UpdateCodStatusDto,
  ) {
    return this.cod.setStatus(id, user, dto.status as CodRecordStatus);
  }

  /** Many records at once (COD page). Records that cannot change are reported, not failed. */
  @Post('records/status-bulk')
  setStatusBulk(@CurrentUser() user: AuthPrincipal, @Body() dto: BulkCodStatusDto) {
    return this.cod.setStatusBulk(user, dto.ids, dto.status as CodRecordStatus);
  }

  /** Correct the COD amount with a reason; the original amount is kept. */
  @Post('records/:id/correct-amount')
  correctAmount(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: CorrectCodAmountDto,
  ) {
    return this.cod.correctAmount(id, user, dto);
  }

  @Post('records/:id/adjustments')
  adjust(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: CreateCodAdjustmentDto,
  ) {
    return this.cod.addManualAdjustment(id, user, dto);
  }
}
