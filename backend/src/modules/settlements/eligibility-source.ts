/**
 * Milestone 10 part A / part B boundary.
 *
 * Part A (this module) owns the settlement, its lines and their lifecycle. It never decides what is
 * eligible. Part B (Milestone 9 eligibility + the FIN-0094 draft builder) provides an
 * `EligibilitySource` under the `SETTLEMENT_ELIGIBILITY_SOURCE` token; until then the default source
 * lists nothing, so only custom and correction lines can be added.
 *
 * Contract for part B:
 *  - `list` returns the eligible items of one client that are not on any settlement line that is not
 *    removed (the database also refuses a second active line, FIN-0093), optionally within a period.
 *  - `resolve` returns the current state of one item (for adding it, and for FIN-0104 refresh and
 *    review), or null when it is no longer eligible. Amounts are the fixed amounts (D-004), never
 *    recomputed from today's plan.
 *  - Every read uses the `db` it is given. Inside a transaction that is the transaction: a second
 *    connection there makes settlement actions of the same moment wait for each other until they time out.
 *  - D-171: the COD and the COD fee are in the item's `currency`; every other fee is in USD. `carrierCost` is
 *    USD, internal and never shown to the client.
 */
import { Prisma, SettlementLineType } from '@prisma/client';

import type { OrderCurrency } from '../../common/money/order-currency';

export const SETTLEMENT_ELIGIBILITY_SOURCE = Symbol('SETTLEMENT_ELIGIBILITY_SOURCE');

/** What a line points to: `oms_order`, `inbound_order`, `outbound_order` or `billing_cycle`. */
export type EligibleSourceType = 'oms_order' | 'inbound_order' | 'outbound_order' | 'billing_cycle';

export type EligibleItemRef = { sourceType: EligibleSourceType; sourceId: string };

export type EligibleItem = EligibleItemRef & {
  lineType: Exclude<SettlementLineType, 'custom' | 'correction'>;
  companyId: string;
  /** The currency of the order; its settlement line gets the same. */
  currency: OrderCurrency;
  description: string;
  /** When the item became chargeable (left the warehouse, COD available, cycle start...). */
  occurredAt: Date;
  /** The COD the line settles (OMS orders with an Available COD only). */
  codRecordId?: string | null;
  codAmount?: string | number;
  fulfillmentFee?: string | number;
  shippingFee?: string | number;
  codFee?: string | number;
  subscriptionFee?: string | number;
  /** In dollars. D-183: `carrierCostLira` comes on top, at the rate of the settlement; it never leaves the server. */
  carrierCost?: string | number | null;
  carrierCostLira?: string;
  /** The billing rule that produced the amounts (FIN-0092, R-062). */
  ruleSnapshot: Record<string, unknown>;
  /** D-170: the order was paid as a returned order; the item is its COD and COD fee only (`late-cod.ts`). */
  lateCod?: { paidLineId: string; settlementNumber: string };
};

export type EligibilityPeriod = { from?: Date | null; to?: Date | null };

/** The transaction the caller is in, or the client when there is none. Required, so no caller forgets it. */
export type EligibilityDb = Prisma.TransactionClient;

export interface EligibilitySource {
  list(companyId: string, period: EligibilityPeriod | undefined, db: EligibilityDb): Promise<EligibleItem[]>;
  resolve(companyId: string, ref: EligibleItemRef, db: EligibilityDb): Promise<EligibleItem | null>;
  /**
   * Optional (D-107): the current state of many items at once, keyed by `refKey`; a missing or null
   * entry means not eligible. The settlement module falls back to `resolve` per item without it.
   */
  resolveMany?(companyId: string, refs: EligibleItemRef[], db: EligibilityDb): Promise<Map<string, EligibleItem | null>>;
  /** Optional (D-111, D-171): orders that would be eligible but are left out, with the reason. Never addable. */
  listLeftOut?(companyId: string, period: EligibilityPeriod | undefined, db: EligibilityDb): Promise<LeftOutItem[]>;
}

export type LeftOutItem = EligibleItemRef & {
  code: 'fee_rule_missing' | 'no_rate' | 'old_currency';
  description: string;
  reason: { en: string; ar: string };
};

export const refKey = (ref: EligibleItemRef) => `${ref.sourceType}:${ref.sourceId}`;

/** Until Milestone 9 eligibility is plugged in: nothing is eligible. */
export class NoEligibilitySource implements EligibilitySource {
  async list(): Promise<EligibleItem[]> {
    return [];
  }

  async resolve(): Promise<EligibleItem | null> {
    return null;
  }
}
