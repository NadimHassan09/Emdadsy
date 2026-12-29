import { COD_AVAILABLE_DISABLE_REASON, disableCarrierUpdatesInTx } from '../shipping/carrier-updates-switch';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  CodRecordStatus,
  FinancialTransactionCategory,
  FinancialTransactionType,
  Prisma,
} from '@prisma/client';

import { storedCurrency } from '../../common/money/order-currency';
import { readManagedUsdToSypRate, toAccountAmount } from './account-currency';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { FinancialAccountsService } from './financial-accounts.service';
import { FinancialPoliciesService } from './financial-policies.service';
import { FinancialTransactionsService } from './financial-transactions.service';
import { ListCodFinancialQueryDto } from './dto/financial.dto';

const isLiraCod = (r: { currency: string }) => storedCurrency(r.currency) === 'SYP_NEW';

/** D-179: the retired accounts are in dollars, and a lira COD never enters them. */
function assertNotLira(r: { currency: string }): void {
  if (isLiraCod(r)) throw new BadRequestException('A COD in SYP is paid on a settlement, not on the client account.');
}

@Injectable()
export class FinancialCodService {
  private readonly logger = new Logger(FinancialCodService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: FinancialAccountsService,
    private readonly policies: FinancialPoliciesService,
    private readonly transactions: FinancialTransactionsService,
  ) {}

  /**
   * Called when an OMS order with COD is created or confirmed delivered.
   * Ensures COD amount is reflected in client's pending balance.
   */
  async recordPendingCod(
    omsOrderId: string,
    tx?: Prisma.TransactionClient,
  ) {
    const client = tx ?? this.prisma;
    const codRecord = await client.codRecord.findUnique({
      where: { omsOrderId },
      include: { omsOrder: true },
    });
    if (!codRecord) return null;

    // If already credited to account, nothing to record as pending
    if (codRecord.creditedToAccountAt) return codRecord;

    // Check if policy allows immediate availability on delivery
    const eligibility = await this.policies.getCodEligibility();
    if (eligibility === 'on_delivered') {
      return this.creditCodToAccount(codRecord.id, 'auto:on_delivered', client);
    }

    // Otherwise, reflect in pendingBalance if not already counted
    // Check if account pendingBalance already covers this
    // We increment pendingBalance atomically for this order if not done
    return codRecord;
  }

  /**
   * Confirm that the carrier has collected the cash from the end recipient.
   */
  async confirmCarrierCollection(
    codRecordId: string,
    user: AuthPrincipal,
    notes?: string,
  ) {
    const codRecord = await this.prisma.codRecord.findUnique({
      where: { id: codRecordId },
      include: { omsOrder: true, adjustments: true },
    });
    if (!codRecord) throw new NotFoundException('COD record not found');

    assertNotLira(codRecord);

    if (codRecord.carrierCollectedAt) {
      this.logger.warn(`COD collection already confirmed for codRecord ${codRecordId}`);
      return codRecord;
    }

    const now = new Date();
    const updated = await this.prisma.codRecord.update({
      where: { id: codRecordId },
      data: {
        carrierCollectedAt: now,
        collectionConfirmedBy: user.id,
        notes: notes ? `${codRecord.notes ?? ''}\n[Collection]: ${notes}`.trim() : codRecord.notes,
      },
      include: { omsOrder: true, adjustments: true },
    });

    // If financial policy is 'on_collection', credit to available balance now
    const eligibility = await this.policies.getCodEligibility();
    if (eligibility === 'on_collection') {
      await this.creditCodToAccount(codRecord.id, user.id);
    }

    return updated;
  }

  /**
   * Confirm that the carrier has remitted the cash to EMDAD.
   */
  async confirmCarrierRemittance(
    codRecordId: string,
    user: AuthPrincipal,
    remittanceReference?: string,
    notes?: string,
  ) {
    const codRecord = await this.prisma.codRecord.findUnique({
      where: { id: codRecordId },
      include: { omsOrder: true, adjustments: true },
    });
    if (!codRecord) throw new NotFoundException('COD record not found');

    assertNotLira(codRecord);

    if (codRecord.carrierRemittedAt) {
      this.logger.warn(`COD remittance already confirmed for codRecord ${codRecordId}`);
      return codRecord;
    }

    if (!codRecord.carrierCollectedAt) {
      throw new BadRequestException(
        'Cannot confirm remittance: the COD has not been collected from the recipient yet. Confirm carrier collection first.',
      );
    }

    const now = new Date();
    const updated = await this.prisma.codRecord.update({
      where: { id: codRecordId },
      data: {
        carrierRemittedAt: now,
        remittanceConfirmedBy: user.id,
        remittanceReference: remittanceReference ?? null,
        notes: notes ? `${codRecord.notes ?? ''}\n[Remittance]: ${notes}`.trim() : codRecord.notes,
      },
      include: { omsOrder: true, adjustments: true },
    });

    // Under default policy 'on_remittance' (or 'on_collection'), credit to available balance
    await this.creditCodToAccount(codRecord.id, user.id);

    return updated;
  }

  /**
   * Credits the collected/remitted COD to the client's current and available balance.
   * Atomically posts a FinancialTransaction and updates CodRecord and ClientFinancialAccount.
   */
  async creditCodToAccount(
    codRecordId: string,
    userId: string,
    externalTx?: Prisma.TransactionClient,
  ) {
    const runner = async (tx: Prisma.TransactionClient) => {
      const record = await tx.codRecord.findUnique({
        where: { id: codRecordId },
        include: { omsOrder: true, adjustments: true },
      });
      if (!record) throw new NotFoundException('COD record not found');
      assertNotLira(record);

      if (record.creditedToAccountAt) {
        this.logger.warn(`COD record ${codRecordId} already credited to account`);
        return record;
      }

      // The account is USD only. Use the amount stored when the record was created; adjustments are in
      // the record currency and are converted with the same rate. A SYP record without a rate is refused.
      const adjSum = record.adjustments.reduce(
        (sum, a) => sum.add(a.amount),
        new Prisma.Decimal(0),
      );
      const rateInfo = record.accountFxRate
        ? { rate: Number(record.accountFxRate), source: record.accountFxSource ?? 'stored' }
        : await readManagedUsdToSypRate(this.prisma);
      const originalUsd =
        record.accountAmount ?? toAccountAmount(record.originalAmount, record.currency, rateInfo)?.amount;
      const adjUsd = toAccountAmount(adjSum, record.currency, rateInfo)?.amount;
      if (!originalUsd || !adjUsd) {
        throw new BadRequestException(
          'No USD/SYP exchange rate is available, so this SYP COD cannot be credited to the client account.',
        );
      }
      const netAmount = originalUsd.add(adjUsd);
      // What was added to pending when the record was created (legacy rows added the raw amount).
      const pendingAdded = record.accountAmount ?? record.originalAmount;

      if (netAmount.lte(0)) {
        this.logger.warn(`COD net amount is <= 0 for record ${codRecordId}, skipping account credit`);
        return record;
      }

      // B15 — optional prep fee debit when liquidity_gap_mode=prep_fee and prep_fee_enabled.
      const prepEnabled = await this.policies.isFlagEnabled('prep_fee_enabled');
      const gapMode = await this.policies.getPolicyValue('liquidity_gap_mode');
      let prepFeeUsd = new Prisma.Decimal(0);
      let prepFeePercent: string | null = null;
      if (prepEnabled && gapMode === 'prep_fee') {
        prepFeePercent = await this.policies.getPolicyValue('prep_fee_percent');
        const pct = Math.min(100, Math.max(0, Number(prepFeePercent) || 0));
        if (pct > 0) {
          prepFeeUsd = netAmount.mul(pct).div(100).toDecimalPlaces(4);
        }
      }

      const idempotencyKey = `cod_credit_ord_${record.omsOrderId}`;
      const now = new Date();

      // Post transaction: credit client current and available balance
      const txn = await this.transactions.postTransaction(
        {
          companyId: record.companyId,
          type: FinancialTransactionType.credit,
          category: FinancialTransactionCategory.cod_credit,
          amount: netAmount,
          currency: 'USD',
          description: `COD Credit for Order ${record.omsOrder.orderNumber}`,
          referenceType: 'oms_order',
          referenceId: record.omsOrderId,
          idempotencyKey,
          createdBy: userId.startsWith('auto:') ? undefined : userId,
          creditAvailable: true,
          metadata: {
            codRecordId: record.id,
            omsOrderId: record.omsOrderId,
            orderNumber: record.omsOrder.orderNumber,
            originalAmount: record.originalAmount.toString(),
            originalCurrency: record.currency,
            fxRate: record.accountFxRate?.toString() ?? null,
            adjustments: record.adjustments.length,
            prepFeeUsd: prepFeeUsd.gt(0) ? prepFeeUsd.toString() : null,
          },
        },
        tx,
      );

      if (prepFeeUsd.gt(0)) {
        await this.transactions.postTransaction(
          {
            companyId: record.companyId,
            type: FinancialTransactionType.debit,
            category: FinancialTransactionCategory.fulfillment_fee,
            amount: prepFeeUsd,
            currency: 'USD',
            description: `Prep fee for COD Order ${record.omsOrder.orderNumber}`,
            referenceType: 'oms_order',
            referenceId: record.omsOrderId,
            idempotencyKey: `prep_fee_ord_${record.omsOrderId}`,
            createdBy: userId.startsWith('auto:') ? undefined : userId,
            debitAvailable: true,
            metadata: {
              codRecordId: record.id,
              omsOrderId: record.omsOrderId,
              orderNumber: record.omsOrder.orderNumber,
              prepFeePercent,
            },
          },
          tx,
        );
      }

      // Decrement pendingBalance and mark credited
      await this.accounts.updateBalances(
        record.companyId,
        {
          pendingDelta: pendingAdded.negated(),
        },
        tx,
      );

      const updated = await tx.codRecord.update({
        where: { id: codRecordId },
        data: {
          status: CodRecordStatus.available,
          availableAt: record.availableAt ?? now,
          creditedToAccountAt: now,
          financialTransactionId: txn.id,
        },
        include: { omsOrder: true, adjustments: true },
      });
      // D-023 (Milestone 6): an Available COD stops carrier updates for its order.
      await disableCarrierUpdatesInTx(tx, {
        omsOrderId: updated.omsOrderId,
        actorId: null,
        reason: COD_AVAILABLE_DISABLE_REASON,
        automatic: true,
      });

      return updated;
    };

    if (externalTx) return runner(externalTx);
    return this.prisma.$transaction((tx) => runner(tx));
  }

  async listCodFinancial(
    params: ListCodFinancialQueryDto,
    user?: AuthPrincipal | { companyId?: string },
  ) {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 25));
    const skip = (page - 1) * limit;

    let companyIdFilter = params.companyId;
    if (user?.companyId) {
      companyIdFilter = user.companyId;
    }

    const where: Prisma.CodRecordWhereInput = {
      ...(companyIdFilter ? { companyId: companyIdFilter } : {}),
      ...(params.status ? { status: params.status as any } : {}),
      // FIN-0044: a client never sees a COD whose delivery was reverted.
      ...(user?.companyId ? { NOT: { status: 'invalidated' as const } } : {}),
      ...(params.search
        ? {
            OR: [
              { omsOrder: { orderNumber: { contains: params.search, mode: 'insensitive' } } },
              // The client never learns of the carrier: only staff search by its number.
              ...(user?.companyId ? [] : [{ omsOrder: { trackingNumber: { contains: params.search, mode: 'insensitive' as const } } }]),
            ],
          }
        : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.codRecord.count({ where }),
      this.prisma.codRecord.findMany({
        where,
        skip,
        take: limit,
        include: {
          company: { select: { id: true, name: true, tradeName: true } },
          omsOrder: {
            select: {
              id: true,
              orderNumber: true,
              status: true,
              recipientName: true,
              trackingNumber: true,
              shippingMethod: true,
              shippingProviderCode: true,
            },
          },
          adjustments: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    // Records stamped at creation keep their own rate; legacy rows without one are shown with the current managed rate.
    // D-179: a lira COD has no dollar value, and a shop never learns the rate.
    const needsRate = items.some((r) => r.accountAmount == null && r.currency !== 'USD' && !isLiraCod(r));
    const liveRate = needsRate ? await readManagedUsdToSypRate(this.prisma) : null;

    const serialized = items.map((r) => {
      const adjSum = r.adjustments.reduce(
        (sum, a) => sum.add(a.amount),
        new Prisma.Decimal(0),
      );
      const currentAmount = r.originalAmount.add(adjSum);
      const rate = r.accountFxRate
        ? { rate: Number(r.accountFxRate), source: r.accountFxSource ?? 'recorded' }
        : liveRate;
      const originalUsd =
        isLiraCod(r) ? null : (r.accountAmount ?? toAccountAmount(r.originalAmount, r.currency, rate)?.amount ?? null);
      const currentUsd = isLiraCod(r) ? null : toAccountAmount(currentAmount, r.currency, rate)?.amount ?? null;
      return {
        id: r.id,
        companyId: r.companyId,
        company: r.company,
        omsOrderId: r.omsOrderId,
        omsOrder: r.omsOrder,
        originalAmount: r.originalAmount.toString(),
        currentAmount: currentAmount.toString(),
        currency: r.currency,
        amountUsd: originalUsd ? originalUsd.toDecimalPlaces(4).toString() : null,
        currentAmountUsd: currentUsd ? currentUsd.toDecimalPlaces(4).toString() : null,
        status: r.status,
        carrierCollectedAt: r.carrierCollectedAt,
        carrierRemittedAt: r.carrierRemittedAt,
        remittanceReference: r.remittanceReference,
        creditedToAccountAt: r.creditedToAccountAt,
        availableAt: r.availableAt,
        paidOutAt: r.paidOutAt,
        createdAt: r.createdAt,
      };
    });

    return {
      items: serialized,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }
}
