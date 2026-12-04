import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { RetiredByGoLive } from '../../common/finance/go-live-switch';
import type { Response } from 'express';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { FinanceAccess } from '../../common/auth/finance-level.guard';
import { InternalAdminGuard } from '../../common/auth/internal-admin.guard';
import { ParseUuidLoosePipe } from '../../common/pipes/parse-uuid-loose.pipe';
import { parseExportFormat, sendTabularExport } from '../../common/utils/tabular-export.util';
import { InvoicePdfService } from '../../pdf/invoice-pdf.service';
import { BillingCyclesService } from './billing-cycles.service';
import { BillingDashboardService } from './billing-dashboard.service';
import { BillingInvoicesService } from './billing-invoices.service';
import { BillingPlansService } from './billing-plans.service';
import { BillingPreviewService } from './billing-preview.service';
import { OrderManualChargesService } from './order-manual-charges.service';
import { BillingOnDemandService } from './on-demand/billing-on-demand.service';
import { BillingAutomationService } from './billing-automation.service';
import { OnDemandInvoiceDto, SaveChargeRulesDto } from './dto/on-demand-invoice.dto';
import { UpdateInvoiceStatusDto } from './dto/update-invoice-status.dto';
import { CreateBillingPlanDto } from './dto/create-billing-plan.dto';
import { CreateInvoiceLineDto } from './dto/create-invoice-line.dto';
import {
  CreateAdHocInvoiceDto,
  UpdateInvoiceDto,
  UpdateInvoiceOrderItemDto,
  UpdateManualInvoiceLineDto,
} from './dto/invoice-mutations.dto';
import {
  ExportBillingInvoicesQueryDto,
  ListBillingInvoicesQueryDto,
} from './dto/list-billing-invoices-query.dto';
import { ListBillingPlansQueryDto } from './dto/list-billing-plans-query.dto';
import { UpdateBillingPlanDto } from './dto/update-billing-plan.dto';
import {
  CreateOrderManualChargeDto,
} from './dto/create-order-manual-charge.dto';
import { UpdateOrderManualChargeDto } from './dto/update-order-manual-charge.dto';

@Controller('billing')
export class BillingController {
  constructor(
    private readonly plans: BillingPlansService,
    private readonly cycles: BillingCyclesService,
    private readonly invoices: BillingInvoicesService,
    private readonly dashboard: BillingDashboardService,
    private readonly preview: BillingPreviewService,
    private readonly orderCharges: OrderManualChargesService,
    private readonly invoicePdf: InvoicePdfService,
    private readonly onDemand: BillingOnDemandService,
    private readonly automation: BillingAutomationService,
  ) {}

  /** CBM snapshot for storage fee calculator (BILLING_AUTOMATION_SPEC §1). */
  @Get('storage-usage')
  @UseGuards(InternalAdminGuard)
  storageUsage(
    @CurrentUser() user: AuthPrincipal,
    @Query('clientId') clientId: string,
    @Query('date') date?: string,
  ) {
    if (!clientId) throw new BadRequestException('clientId is required.');
    return this.automation.storageUsage(user, clientId, date);
  }

  /** Incentive discount eligibility (BILLING_AUTOMATION_SPEC §2). */
  @Get('incentive-check')
  @UseGuards(InternalAdminGuard)
  incentiveCheck(
    @CurrentUser() user: AuthPrincipal,
    @Query('clientId') clientId: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    if (!clientId) throw new BadRequestException('clientId is required.');
    return this.automation.incentiveCheck(user, clientId, from, to);
  }

  /** Order tables for redesigned invoice page (INVOICE_REDESIGN_SPEC §4). */
  @Get('invoice-orders')
  @UseGuards(InternalAdminGuard)
  invoiceOrders(
    @CurrentUser() user: AuthPrincipal,
    @Query('clientId') clientId: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    if (!clientId) throw new BadRequestException('clientId is required.');
    return this.automation.invoiceOrders(user, clientId, from, to);
  }

  @Get('capacity')
  @UseGuards(InternalAdminGuard)
  capacitySummary() {
    return this.plans.getCapacitySummary();
  }

  @Get('companies/:companyId/storage')
  @UseGuards(InternalAdminGuard)
  companyStorage(
    @CurrentUser() user: AuthPrincipal,
    @Param('companyId', ParseUuidLoosePipe) companyId: string,
  ) {
    return this.plans.getCompanyStorageSummary(companyId, user);
  }

  @Get('plans')
  listPlans(@CurrentUser() user: AuthPrincipal, @Query() query: ListBillingPlansQueryDto) {
    return this.plans.listPage(user, query);
  }

  @Get('plans/:id')
  getPlan(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.plans.findById(user, id);
  }

  @Post('plans')
  @FinanceAccess('write')
  createPlan(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateBillingPlanDto) {
    return this.plans.create(user, dto);
  }

  @Patch('plans/:id')
  @FinanceAccess('write')
  updatePlan(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: UpdateBillingPlanDto,
  ) {
    return this.plans.update(user, id, dto);
  }

  @Post('plans/:id/renew')
  @FinanceAccess('write')
  renewPlan(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.plans.renew(user, id);
  }

  @Get('cycles')
  listCycles(@CurrentUser() user: AuthPrincipal, @Query('companyId') companyId?: string) {
    return this.cycles.list(user, companyId);
  }

  @Get('cycles/expiring-soon')
  listExpiringSoon(
    @CurrentUser() user: AuthPrincipal,
    @Query('limit') limit?: string,
  ) {
    const n = limit ? Number.parseInt(limit, 10) : 5;
    return this.cycles.listExpiringSoon(user, Number.isFinite(n) ? n : 5);
  }

  @Get('cycles/:id')
  getCycle(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.cycles.findById(user, id);
  }

  @Post('cycles/:id/renew')
  @UseGuards(InternalAdminGuard)
  renewCycle(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.cycles.renew(user, id);
  }

  @Get('invoices')
  listInvoices(@CurrentUser() user: AuthPrincipal, @Query() query: ListBillingInvoicesQueryDto) {
    return this.invoices.listPage(user, query);
  }

  /** Branded Excel / CSV of the invoice list with the same filters (must stay above `invoices/:id`). */
  @Get('invoices/export')
  async exportInvoices(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: ExportBillingInvoicesQueryDto,
    @Res() res: Response,
  ) {
    const result = await this.invoices.exportInvoices(user, query, parseExportFormat(query.format));
    return sendTabularExport(res, result);
  }

  @Post('invoices/ad-hoc')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  createAdHocInvoice(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreateAdHocInvoiceDto,
  ) {
    return this.invoices.createAdHoc(user, dto);
  }

  @Get('charge-rules/:companyId')
  @UseGuards(InternalAdminGuard)
  getChargeRules(@CurrentUser() user: AuthPrincipal, @Param('companyId', ParseUuidLoosePipe) companyId: string) {
    return this.onDemand.getRules(user, companyId);
  }

  @Put('charge-rules/:companyId')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  saveChargeRules(
    @CurrentUser() user: AuthPrincipal,
    @Param('companyId', ParseUuidLoosePipe) companyId: string,
    @Body() dto: SaveChargeRulesDto,
  ) {
    return this.onDemand.saveRules(user, companyId, dto.rules);
  }

  @Post('invoices/on-demand/preview')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  previewOnDemand(@CurrentUser() user: AuthPrincipal, @Body() dto: OnDemandInvoiceDto) {
    return this.onDemand.preview(user, dto);
  }

  @Post('invoices/on-demand')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  createOnDemand(@CurrentUser() user: AuthPrincipal, @Body() dto: OnDemandInvoiceDto) {
    return this.onDemand.createOnDemand(user, dto);
  }

  @Post('invoices/:id/settle')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  settleInvoice(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.onDemand.settleFromBalance(user, id);
  }

  @Get('invoices/:id/breakdown')
  invoiceBreakdown(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.onDemand.breakdown(user, id, 'admin');
  }

  @Patch('invoices/:id/order-items/:orderItemId')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  updateInvoiceOrderItem(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Param('orderItemId', ParseUuidLoosePipe) orderItemId: string,
    @Body() body: UpdateInvoiceOrderItemDto,
  ) {
    return this.onDemand.updateOrderItem(user, id, orderItemId, body);
  }

  /** Idempotent repair: rebuild the invoice header total from its lines. */
  @Post('invoices/:id/recompute-totals')
  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  recomputeInvoiceTotals(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.onDemand.recomputeInvoiceTotals(user, id);
  }

  @Get('dashboard/summary')
  dashboardSummary(@CurrentUser() user: AuthPrincipal) {
    return this.dashboard.getSummary(user);
  }

  @Get('dashboard/expiring-buckets')
  expiringBuckets(@CurrentUser() user: AuthPrincipal) {
    return this.dashboard.listExpiringBuckets(user);
  }

  @Get('preview')
  cyclePreview(
    @CurrentUser() user: AuthPrincipal,
    @Query('companyId') companyId: string,
  ) {
    return this.preview.getCompanyPreview(user, companyId);
  }

  @Get('dashboard/overdue-clients')
  listOverdueClients(
    @CurrentUser() user: AuthPrincipal,
    @Query('limit') limit?: string,
  ) {
    const n = limit ? Number.parseInt(limit, 10) : 5;
    return this.dashboard.listOverdueClients(user, Number.isFinite(n) ? n : 5);
  }

  @Get('dashboard/recent-invoices')
  listRecentInvoices(
    @CurrentUser() user: AuthPrincipal,
    @Query('limit') limit?: string,
  ) {
    const n = limit ? Number.parseInt(limit, 10) : 5;
    return this.dashboard.listRecentInvoices(user, Number.isFinite(n) ? n : 5);
  }

  @Get('dashboard/suspended-accounts')
  listSuspendedAccounts(
    @CurrentUser() user: AuthPrincipal,
    @Query('limit') limit?: string,
  ) {
    const n = limit ? Number.parseInt(limit, 10) : 5;
    return this.dashboard.listSuspendedAccounts(user, Number.isFinite(n) ? n : 5);
  }

  @Get('invoices/:id')
  getInvoice(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.invoices.findById(user, id);
  }

  @Get('invoices/:id/pdf')
  async downloadInvoicePdf(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Res() res: Response,
  ): Promise<void> {
    await this.invoices.findById(user, id);
    const buffer = await this.invoicePdf.renderInvoicePdf(id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="invoice-${id}.pdf"`);
    res.setHeader('Content-Length', buffer.byteLength.toString());
    res.end(buffer);
  }

  @Patch('invoices/:id')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  updateInvoice(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: UpdateInvoiceDto,
  ) {
    return this.invoices.updateInvoice(user, id, dto);
  }

  @Post('invoices/:id/issue')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  issueInvoice(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.invoices.issueInvoice(user, id);
  }

  @Patch('invoices/:id/status')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  updateInvoiceStatus(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: UpdateInvoiceStatusDto,
  ) {
    return this.invoices.updateStatus(user, id, dto.status);
  }

  @Post('invoices/:id/lines')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  addInvoiceLine(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: CreateInvoiceLineDto,
  ) {
    return this.invoices.addLine(user, id, dto);
  }

  @Patch('invoices/:id/lines/:lineId')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  updateInvoiceLine(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Param('lineId', ParseUuidLoosePipe) lineId: string,
    @Body() dto: UpdateManualInvoiceLineDto,
  ) {
    return this.invoices.updateManualLine(user, id, lineId, dto);
  }

  @Delete('invoices/:id/lines/:lineId')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  removeInvoiceLine(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Param('lineId', ParseUuidLoosePipe) lineId: string,
  ) {
    return this.invoices.removeManualLine(user, id, lineId);
  }

  @Get('order-charges')
  listOrderCharges(
    @CurrentUser() user: AuthPrincipal,
    @Query('referenceType') referenceType: string,
    @Query('referenceId', ParseUuidLoosePipe) referenceId: string,
  ) {
    return this.orderCharges.listForReference(user, referenceType, referenceId);
  }

  @Post('order-charges')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  createOrderCharge(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreateOrderManualChargeDto,
  ) {
    return this.orderCharges.create(user, dto);
  }

  @Patch('order-charges/:id')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  updateOrderCharge(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: UpdateOrderManualChargeDto,
  ) {
    return this.orderCharges.update(user, id, dto);
  }

  @Delete('order-charges/:id')

  @RetiredByGoLive()
  @UseGuards(InternalAdminGuard)
  removeOrderCharge(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
  ) {
    return this.orderCharges.remove(user, id);
  }
}
