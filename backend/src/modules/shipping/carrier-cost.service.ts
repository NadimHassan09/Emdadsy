import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { normalizeCurrency } from '../../common/money/currency';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertAllowed, canCorrectCarrierCost } from '../settlements/settlement-permissions';

/**
 * What a carrier charges Imdad for a shipment (internal only, never shown to the client).
 * 1. The quote is stored as the cost when the shipment is created.
 * 2. A carrier webhook or poll with a cost replaces it (ShippingTrackingService).
 * 3. Finance can correct it by hand, with a reason, when the carrier never sends a cost.
 * Every change is kept in carrier_cost_changes.
 */
@Injectable()
export class CarrierCostService {
  private readonly logger = new Logger(CarrierCostService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Stores the order's carrier quote as the shipment cost. Does nothing when the shipment already
   * has a cost (from an earlier call, a webhook or a correction) or the order has no quote.
   */
  async recordQuotedCost(carrierShipmentId: string): Promise<'recorded' | 'already_has_cost' | 'no_quote'> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM carrier_shipments WHERE id = ${carrierShipmentId}::uuid FOR UPDATE`;
      const shipment = await tx.carrierShipment.findUnique({
        where: { id: carrierShipmentId },
        select: {
          id: true,
          providerCode: true,
          shippingCost: true,
          outboundOrder: { select: { shippingQuotedPrice: true, shippingQuotedCurrency: true } },
        },
      });
      if (!shipment) throw new NotFoundException('Carrier shipment not found.');
      if (shipment.shippingCost != null) return 'already_has_cost';
      const quote = shipment.outboundOrder?.shippingQuotedPrice;
      if (quote == null || quote.lt(0)) return 'no_quote';
      const currency = shipment.outboundOrder?.shippingQuotedCurrency
        ? normalizeCurrency(shipment.outboundOrder.shippingQuotedCurrency)
        : null;
      await tx.carrierShipment.update({
        where: { id: shipment.id },
        // No event time: any later carrier event with a cost replaces the quote.
        data: { shippingCost: quote, currency, shippingCostSource: 'quote', shippingCostEventAt: null },
      });
      await tx.carrierCostChange.create({
        data: {
          carrierShipmentId: shipment.id,
          amount: quote,
          currency,
          providerCode: shipment.providerCode,
          source: 'quote',
          applied: true,
        },
      });
      return 'recorded';
    });
  }

  /** Best effort after a shipment is created: a failure here must never fail the shipment. */
  async recordQuotedCostSafely(carrierShipmentId: string): Promise<void> {
    try {
      await this.recordQuotedCost(carrierShipmentId);
    } catch (err) {
      this.logger.warn(
        `Could not store the quoted carrier cost for shipment ${carrierShipmentId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Manual correction, e.g. from the carrier's statement. Super Admin and Finance only, with a reason.
   * The correction time becomes the cost time, so only carrier events newer than it can replace it.
   */
  async correctManually(
    user: AuthPrincipal,
    carrierShipmentId: string,
    input: { amount: number | string; currency: string; reason: string },
  ) {
    assertAllowed(canCorrectCarrierCost(user.role), 'correct a carrier cost');
    const reason = (input.reason ?? '').trim();
    if (!reason) throw new BadRequestException('Enter a reason for the carrier-cost correction.');
    let amount: Prisma.Decimal;
    try {
      amount = new Prisma.Decimal(String(input.amount ?? ''));
    } catch {
      throw new BadRequestException('The carrier cost must be a number.');
    }
    if (!amount.isFinite() || amount.lt(0)) {
      throw new BadRequestException('The carrier cost must be 0 or more.');
    }
    const rawCurrency = (input.currency ?? '').trim().toUpperCase();
    if (!['USD', 'SYP', 'SYP_NEW'].includes(rawCurrency)) {
      throw new BadRequestException('Choose the currency of the carrier cost: USD, SYP (old) or SYP_NEW.');
    }
    const currency = normalizeCurrency(rawCurrency);

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM carrier_shipments WHERE id = ${carrierShipmentId}::uuid FOR UPDATE`;
      const shipment = await tx.carrierShipment.findUnique({
        where: { id: carrierShipmentId },
        select: { id: true, providerCode: true, shippingCost: true, currency: true },
      });
      if (!shipment) throw new NotFoundException('Carrier shipment not found.');
      const now = new Date();
      await tx.carrierShipment.update({
        where: { id: shipment.id },
        data: { shippingCost: amount, currency, shippingCostSource: 'manual', shippingCostEventAt: now },
      });
      const change = await tx.carrierCostChange.create({
        data: {
          carrierShipmentId: shipment.id,
          previousAmount: shipment.shippingCost,
          previousCurrency: shipment.currency,
          amount,
          currency,
          providerCode: shipment.providerCode,
          eventAt: now,
          source: 'manual',
          applied: true,
          reason,
          actorUserId: user.id,
        },
      });
      return {
        id: change.id,
        carrierShipmentId: shipment.id,
        previousAmount: shipment.shippingCost?.toString() ?? null,
        previousCurrency: shipment.currency,
        amount: amount.toString(),
        currency,
        reason,
        actorId: user.id,
        at: change.createdAt,
      };
    });
  }
}
