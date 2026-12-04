import {
  Body,
  Controller,
  ForbiddenException,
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
import { FinanceAccessGuard } from '../../common/auth/finance-access.guard';
import { ParseUuidLoosePipe } from '../../common/pipes/parse-uuid-loose.pipe';
import { parseExportFormat, sendTabularExport } from '../../common/utils/tabular-export.util';
import { FinancialAccountsService } from './financial-accounts.service';
import { FinancialTransactionsService } from './financial-transactions.service';
import { FinancialPoliciesService } from './financial-policies.service';
import { FinancialCodService } from './financial-cod.service';
import { FinancialPayoutsService } from './financial-payouts.service';
import { FinancialCarrierCostsService } from './financial-carrier-costs.service';
import { FinancialFloatReconciliationService } from './financial-float-reconciliation.service';
import {
  ConfirmCodCollectionDto,
  ConfirmCodRemittanceDto,
  ExportFinancialTransactionsQueryDto,
  ListCodFinancialQueryDto,
  ListFinancialTransactionsQueryDto,
  ListPayoutsQueryDto,
  PostManualAdjustmentDto,
  RecordPayoutPaidDto,
  ReviewPayoutDto,
  UpdateFinancialPolicyDto,
} from './dto/financial.dto';

@UseGuards(FinanceAccessGuard)
@Controller('finance')
export class FinancialController {
  constructor(
    private readonly accounts: FinancialAccountsService,
    private readonly transactions: FinancialTransactionsService,
    private readonly policies: FinancialPoliciesService,
    private readonly cod: FinancialCodService,
    private readonly payouts: FinancialPayoutsService,
    private readonly carrierCosts: FinancialCarrierCostsService,
    private readonly floatRecon: FinancialFloatReconciliationService,
  ) {}

  @Get('overview')
  getOverview() {
    return this.accounts.getFinancialOverview();
  }

  /** Audit (dryRun, default) or repair pending balances and COD USD amounts. Super admin only. */
  @Post('accounts/reconcile')
  @RetiredByGoLive()
  reconcile(@CurrentUser() user: AuthPrincipal, @Body() body: { dryRun?: boolean }) {
    if (user.role !== 'super_admin') {
      throw new ForbiddenException('Only a super admin can reconcile finance accounts.');
    }
    return this.accounts.reconcileAccounts(body?.dryRun !== false);
  }

  @Get('accounts')
  listAccounts(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.accounts.listAccounts({
      search,
      status,
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : 25,
    });
  }

  @Get('accounts/:companyId')
  getAccount(@Param('companyId', ParseUuidLoosePipe) companyId: string) {
    return this.accounts.getAccount(companyId);
  }

  @Get('transactions')
  listTransactions(
    @Query() query: ListFinancialTransactionsQueryDto,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.transactions.listTransactions(query, user);
  }

  /** Branded Excel / CSV of the transaction log with the same filters as the list. */
  @Get('transactions/export')
  async exportTransactions(
    @Query() query: ExportFinancialTransactionsQueryDto,
    @CurrentUser() user: AuthPrincipal,
    @Res() res: Response,
  ) {
    const result = await this.transactions.exportTransactions(
      query,
      parseExportFormat(query.format),
      user,
    );
    return sendTabularExport(res, result);
  }

  @Post('transactions/adjustment')

  @RetiredByGoLive()
  createAdjustment(
    @Body() dto: PostManualAdjustmentDto,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.transactions.createManualAdjustment(dto, user);
  }

  @Get('cod')
  listCod(
    @Query() query: ListCodFinancialQueryDto,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.cod.listCodFinancial(query, user);
  }

  @Post('cod/:id/confirm-collection')

  @RetiredByGoLive()
  confirmCodCollection(
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: ConfirmCodCollectionDto,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.cod.confirmCarrierCollection(id, user, dto.notes);
  }

  @Post('cod/:id/confirm-remittance')

  @RetiredByGoLive()
  confirmCodRemittance(
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: ConfirmCodRemittanceDto,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.cod.confirmCarrierRemittance(
      id,
      user,
      dto.remittanceReference,
      dto.notes,
    );
  }

  @Get('payouts')
  listPayouts(
    @Query() query: ListPayoutsQueryDto,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.payouts.listPayouts(query, user);
  }

  @Patch('payouts/:id/review')

  @RetiredByGoLive()
  reviewPayout(
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: ReviewPayoutDto,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.payouts.reviewPayout(id, dto, user);
  }

  @Post('payouts/:id/record-paid')

  @RetiredByGoLive()
  recordPayoutPaid(
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() dto: RecordPayoutPaidDto,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.payouts.recordPayoutPaid(id, dto, user);
  }

  @Get('policies')
  getPolicies() {
    return this.policies.getAllPolicies();
  }

  @Put('policies/:key')

  @RetiredByGoLive()
  updatePolicy(
    @Param('key') key: string,
    @Body() dto: UpdateFinancialPolicyDto,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.policies.updatePolicy(key, dto.value, user, dto.description);
  }

  @Get('carrier-costs')
  listCarrierCosts(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('providerCode') providerCode?: string,
    @Query('search') search?: string,
    @Query('paidStatus') paidStatus?: 'paid' | 'unpaid' | 'all',
  ) {
    return this.carrierCosts.listCarrierCosts({
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : 25,
      providerCode,
      search,
      paidStatus,
    });
  }

  @Post('carrier-costs/:id/mark-paid')
  markCarrierCostPaid(
    @Param('id', ParseUuidLoosePipe) id: string,
    @Body() body: { reference?: string; notes?: string },
  ) {
    return this.carrierCosts.markCarrierCostPaid(id, body);
  }

  /** B12 — In-transit float indicator (gated by in_transit_float_enabled). */
  @Get('float/in-transit')
  getInTransitFloat(
    @Query('providerCode') providerCode?: string,
    @Query('alertLimitUsd') alertLimitUsd?: string,
  ) {
    return this.floatRecon.getInTransitFloat({
      providerCode,
      alertLimitUsd: alertLimitUsd ? Number(alertLimitUsd) : undefined,
    });
  }

  /** B12 — Compare carrier statement rows to EMDAD shipments (gated by carrier_reconciliation_enabled). */
  @Post('float/reconcile')
  @RetiredByGoLive()
  reconcileCarrierStatement(
    @Body()
    body: {
      providerCode?: string;
      rows: Array<{ awb: string; amount: number; currency?: string }>;
    },
  ) {
    return this.floatRecon.reconcileCarrierStatement({
      providerCode: body?.providerCode,
      rows: Array.isArray(body?.rows) ? body.rows : [],
    });
  }
}
