import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';

import { parseExportFormat, sendTabularExport } from '../../common/utils/tabular-export.util';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { FinanceAccess } from '../../common/auth/finance-level.guard';
import { SuperAdminGuard } from '../../common/auth/super-admin.guard';
import { RequiresSettlements, settlementsEnabled } from '../../common/finance/go-live-switch';
import {
  AddSettlementItemsDto,
  CorrectionLineDto,
  CreateSettlementDto,
  CustomLineDto,
  IssueSettlementDto,
  LineAmountsDto,
  ListSettlementsQueryDto,
  ReasonDto,
  RequiredReasonDto,
  SettleDto,
  SettlementRateDto,
  ShippingFeeDto,
} from './settlements.dto';
import { sendPdf, SettlementClientPdfService } from './settlement-client-pdf';
import { SaveSettlementPdfLayoutDto, SettlementPdfQueryDto } from './settlement-pdf-layout';
import { SettlementsService } from './settlements.service';
import { reportLang } from '../../pdf/report-document';

/** FIN-0212: tells the admin app whether to show settlements (the switch itself is server-side). */
@Controller('finance/features')
export class FinanceFeaturesController {
  @Get()
  @FinanceAccess('read')
  features() {
    return { settlementsEnabled: settlementsEnabled() };
  }
}

/** Milestone 10 part A: admin settlements, behind the go-live switch (404 while off). */
@RequiresSettlements()
@Controller('finance/settlements')
export class SettlementsController {
  constructor(
    private readonly settlements: SettlementsService,
    private readonly clientPdf: SettlementClientPdfService,
  ) {}

  @Get()
  @FinanceAccess('read')
  list(@CurrentUser() user: AuthPrincipal, @Query() query: ListSettlementsQueryDto) {
    return this.settlements.list(user, query);
  }

  /** FIN-0121: the finance dashboard (declared before `:id`). */
  @Get('dashboard')
  @FinanceAccess('read')
  dashboard(@CurrentUser() user: AuthPrincipal, @Query('companyId') companyId?: string) {
    return this.settlements.dashboard(user, { companyId: companyId || undefined });
  }

  /** FIN-0218: Excel (default) or CSV of one settlement. */
  @Get(':id/export')
  @FinanceAccess('read')
  async export(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ) {
    return sendTabularExport(res, await this.settlements.exportOne(user, id, parseExportFormat(format)));
  }

  @Get(':id/client-copy')
  @FinanceAccess('read')
  clientCopy(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.settlements.clientCopy(user, id);
  }

  /** P-007: the client copy as an A4 PDF, sorted and grouped as asked, else as saved for the client. */
  @Get(':id/client-copy.pdf')
  @FinanceAccess('read')
  async clientCopyPdf(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: SettlementPdfQueryDto,
    @Res() res: Response,
  ) {
    const { copy, layout } = await this.settlements.clientPdfData(user, id, query);
    sendPdf(res, await this.clientPdf.render(copy, reportLang(query.lang), layout));
  }

  @Get(':id/pdf-layout')
  @FinanceAccess('read')
  pdfLayout(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.settlements.pdfLayout(user, id);
  }

  @Put(':id/pdf-layout')
  @FinanceAccess('write')
  savePdfLayout(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveSettlementPdfLayoutDto) {
    return this.settlements.savePdfLayout(user, id, dto);
  }

  @Post()
  @FinanceAccess('write')
  create(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateSettlementDto) {
    return this.settlements.createDraft(user, dto);
  }

  @Get(':id')
  @FinanceAccess('read')
  get(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.settlements.get(user, id);
  }

  @Get(':id/eligible')
  @FinanceAccess('write')
  eligible(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.settlements.eligible(user, id);
  }

  @Get(':id/left-out')
  @FinanceAccess('write')
  leftOut(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.settlements.leftOut(user, id);
  }

  @Post(':id/items')
  @FinanceAccess('write')
  addItems(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddSettlementItemsDto) {
    return this.settlements.addItems(user, id, dto.items, dto.reason);
  }

  @Post(':id/lines/:lineId/remove')
  @FinanceAccess('write')
  removeLine(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Body() dto: ReasonDto,
  ) {
    return this.settlements.removeLine(user, id, lineId, dto.reason);
  }

  @Post(':id/custom-lines')
  @FinanceAccess('write')
  addCustom(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CustomLineDto) {
    return this.settlements.addCustomLine(user, id, dto);
  }

  @Post(':id/correction-lines')
  @FinanceAccess('write')
  addCorrection(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CorrectionLineDto) {
    return this.settlements.addCorrectionLine(user, id, dto);
  }

  @Patch(':id/lines/:lineId/shipping-fee')
  @FinanceAccess('write')
  shippingFee(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Body() dto: ShippingFeeDto,
  ) {
    return this.settlements.editShippingFee(user, id, lineId, dto);
  }

  /** D-143: edit any money amount of a line (Draft or Issued), with a reason. Staff with finance write only. */
  @Patch(':id/lines/:lineId/amounts')
  @FinanceAccess('write')
  amounts(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Body() dto: LineAmountsDto,
  ) {
    return this.settlements.editAmounts(user, id, lineId, dto);
  }

  @Post(':id/lines/:lineId/apply-source-change')
  @FinanceAccess('write')
  applySourceChange(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Body() dto: RequiredReasonDto,
  ) {
    return this.settlements.applySourceChange(user, id, lineId, dto.reason);
  }

  @Post(':id/refresh')
  @FinanceAccess('write')
  refresh(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.settlements.refresh(user, id);
  }

  /** D-174: a special exchange rate for this draft alone; null goes back to the global one. */
  @Put(':id/rate')
  @FinanceAccess('write')
  @UseGuards(SuperAdminGuard)
  setRate(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SettlementRateDto) {
    return this.settlements.setRate(user, id, dto);
  }

  @Post(':id/issue')
  @FinanceAccess('write')
  issue(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IssueSettlementDto) {
    return this.settlements.issue(user, id, dto);
  }

  @Post(':id/settle')
  @FinanceAccess('write')
  settle(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SettleDto) {
    return this.settlements.settle(user, id, dto);
  }

  @Post(':id/cancel')
  @FinanceAccess('write')
  cancel(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RequiredReasonDto) {
    return this.settlements.cancel(user, id, dto.reason);
  }
}
