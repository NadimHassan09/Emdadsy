import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { ExpressReturnDto, ExpressReturnValidateDto } from './dto/express-return.dto';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { ParseUuidLoosePipe } from '../../common/pipes/parse-uuid-loose.pipe';
import {
  ApproveOmsReturnDto,
  CreateOmsReturnDto,
  ImportOmsReturnsDto,
  PreviewOmsReturnDto,
  RejectOmsReturnDto,
  UpdateOmsReturnPlanDto,
} from './dto/oms-return.dto';
import {
  ListOmsReturnsQueryDto,
  OmsReturnsExportDto,
  OmsReturnsService,
} from './oms-returns.service';

@Controller('oms/returns')
export class OmsReturnsController {
  constructor(private readonly returns: OmsReturnsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: ListOmsReturnsQueryDto,
  ) {
    return this.returns.list(user, query);
  }

  /** Must stay above `:id` so "export" is not parsed as a UUID. */
  @Get('export')
  @Header('Cache-Control', 'no-store')
  async export(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: ListOmsReturnsQueryDto,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ) {
    return this.sendExport(user, query, format, res);
  }

  /** Owner 2026-12-07: same export with the ticked returns (`ids`) in the body. */
  @Post('export')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async exportPost(@CurrentUser() user: AuthPrincipal, @Body() dto: OmsReturnsExportDto, @Res() res: Response) {
    return this.sendExport(user, dto, dto.format, res);
  }

  private async sendExport(
    user: AuthPrincipal,
    query: OmsReturnsExportDto,
    format: string | undefined,
    res: Response,
  ) {
    if (String(format ?? 'xlsx').toLowerCase() === 'csv') {
      const result = await this.returns.exportCsv(user, query);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.setHeader('X-Export-Row-Count', String(result.rowCount));
      res.setHeader('X-Export-Truncated', result.truncated ? 'true' : 'false');
      return res.send(result.body);
    }
    const result = await this.returns.exportXlsx(user, query);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('X-Export-Row-Count', String(result.rowCount));
    res.setHeader('X-Export-Truncated', result.truncated ? 'true' : 'false');
    return res.send(result.buffer);
  }

  @Post()
  create(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreateOmsReturnDto,
  ) {
    return this.returns.create(user, dto);
  }

  @Post('express')
  expressReturn(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: ExpressReturnDto,
  ) {
    return this.returns.expressReturn(user, body);
  }

  @Post('express/validate')
  validateExpressReturn(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: ExpressReturnValidateDto,
  ) {
    return this.returns.validateOrdersForExpressReturn(user, body);
  }

  /** Normal Return only — resolve order + returnable lines. */
  @Post('preview')
  preview(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: PreviewOmsReturnDto,
  ) {
    return this.returns.previewNormalReturn(user, dto);
  }

  /** Normal Return CSV — validate only (no create); review then Confirm in UI. */
  @Post('import/validate')
  validateImportRows(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: ImportOmsReturnsDto,
  ) {
    return this.returns.validateNormalReturnImport(user, dto);
  }

  /** Normal Return CSV — create after validate (prefer UI Confirm + POST /oms/returns). */
  @Post('import')
  importRows(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: ImportOmsReturnsDto,
  ) {
    return this.returns.importNormalReturns(user, dto);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.returns.findById(id, user);
  }

  @Patch(':id/plan')
  updatePlan(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: UpdateOmsReturnPlanDto,
  ) {
    return this.returns.updatePlan(id, user, dto);
  }

  @Post(':id/approve')
  approve(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: ApproveOmsReturnDto,
  ) {
    return this.returns.approve(id, user, dto);
  }

  @Post(':id/complete-receiving')
  completeReceiving(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.returns.completeReceivingAdmin(id, user);
  }

  @Post(':id/complete-putaway')
  completePutaway(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.returns.completePutawayAdmin(id, user);
  }

  @Post(':id/reject')
  reject(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: RejectOmsReturnDto,
  ) {
    return this.returns.reject(id, user, dto);
  }

  @Post(':id/confirm')
  confirm(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.returns.confirmReturn(id, user);
  }

  @Post('confirm-bulk')
  confirmBulk(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: { ids: string[] },
  ) {
    return this.returns.confirmReturnsBulk(body.ids, user);
  }

  @Post('confirm-by-scan')
  confirmByScan(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: { code: string },
  ) {
    return this.returns.confirmReturnByScan(user, body.code);
  }

  @Post(':id/rollback')
  rollback(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body?: { targetStatus?: 'out_for_delivery' | 'ready_to_ship' },
  ) {
    return this.returns.rollbackReturn(id, user, body);
  }
}
