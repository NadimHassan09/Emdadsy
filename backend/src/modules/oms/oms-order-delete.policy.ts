import { OmsOrderStatus } from '@prisma/client';

import { InvalidStateException } from '../../common/errors/domain-exceptions';

/**
 * OMS order hard-delete rules.
 * Only cancelled orders may be deleted; all other statuses stay for audit.
 */

export function isOmsOrderDeletable(
  status: OmsOrderStatus | string | null | undefined,
): boolean {
  return status === OmsOrderStatus.cancelled || status === 'cancelled';
}

export function omsOrderDeleteBlockedMessage(
  status: OmsOrderStatus | string | null | undefined,
): string {
  if (status === OmsOrderStatus.completed || status === 'completed') {
    return (
      'Completed OMS orders cannot be deleted. ' +
      'They must remain available for audit and traceability.'
    );
  }
  const label = typeof status === 'string' && status.trim() ? status : String(status ?? 'unknown');
  return (
    `Only cancelled OMS orders can be deleted. ` +
    `This order is "${label}" and must stay available for operational history.`
  );
}

export function assertOmsOrderDeletable(
  status: OmsOrderStatus | string | null | undefined,
): void {
  if (!isOmsOrderDeletable(status)) {
    throw new InvalidStateException(omsOrderDeleteBlockedMessage(status));
  }
}

// ---- Milestone 14: permanent deletion (FIN-0189, FIN-0191; D-014, D-040) ----------------------

/** Roles that may permanently delete a cancelled OMS order (D-014). */
export const OMS_ORDER_DELETE_ROLES: ReadonlySet<string> = new Set(['super_admin', 'wh_manager']);

export function canRoleDeleteOmsOrder(role: string | null | undefined): boolean {
  return !!role && OMS_ORDER_DELETE_ROLES.has(role);
}

/** Minimum length of the deletion reason (same rule as the COD correction reason, D-028). */
export const OMS_ORDER_DELETE_REASON_MIN = 3;
export const OMS_ORDER_DELETE_REASON_MAX = 500;

export type OmsOrderDeleteBlockerCode =
  | 'not_cancelled'
  | 'on_invoice_or_settlement'
  | 'cod_paid_or_settled'
  | 'has_return'
  | 'live_carrier_shipment'
  | 'stock_not_restored';

export type OmsOrderDeleteBlocker = { code: OmsOrderDeleteBlockerCode; message: string };

/** One stock movement of the linked outbound order (inventory ledger row). */
export type OutboundStockMovement = {
  productId: string;
  lotId: string | null;
  fromLocationId: string | null;
  toLocationId: string | null;
  quantity: string | number;
};

/** Everything the deletion rules look at, read in the deleting transaction. */
export type OmsOrderDeleteFacts = {
  status: string;
  /** Invoice / settlement lines of the order or its outbound, including removed and uncharged ones. */
  billingLineCount: number;
  /** COD record status, null when the order has no COD record. */
  codStatus: string | null;
  /** The COD was credited to the client's account (financial transaction written). */
  codCredited: boolean;
  /** OMS returns plus WMS return orders of the outbound, any status. */
  returnCount: number;
  /** Carrier shipments that are not superseded and not failed (AWBs shown in the message). */
  liveShipmentAwbs: string[];
  stockMovements: OutboundStockMovement[];
};

/**
 * Q-31 / D-040: stock taken for the order counts as "no stock movement" only when every movement is
 * exactly reversed: for each product, lot and location the quantities taken out and put back match.
 */
export function stockFullyRestored(movements: OutboundStockMovement[]): boolean {
  const net = new Map<string, number>();
  const add = (productId: string, lotId: string | null, locationId: string, qty: number) => {
    const key = `${productId}|${lotId ?? ''}|${locationId}`;
    net.set(key, (net.get(key) ?? 0) + qty);
  };
  for (const m of movements) {
    // Ledger quantities have 4 decimals; work in ten-thousandths to avoid float drift.
    const qty = Math.round(Number(m.quantity) * 10_000);
    if (m.fromLocationId) add(m.productId, m.lotId, m.fromLocationId, -qty);
    if (m.toLocationId) add(m.productId, m.lotId, m.toLocationId, qty);
    // A movement with neither location cannot be matched: treat it as not restored.
    if (!m.fromLocationId && !m.toLocationId && qty !== 0) return false;
  }
  for (const v of net.values()) if (v !== 0) return false;
  return true;
}

/** Every reason the order may not be deleted, in a fixed order; empty means deletable (D-014). */
export function omsOrderDeleteBlockers(f: OmsOrderDeleteFacts): OmsOrderDeleteBlocker[] {
  const out: OmsOrderDeleteBlocker[] = [];
  if (f.status !== 'cancelled') {
    out.push({
      code: 'not_cancelled',
      message: `Only cancelled orders can be deleted. This order is "${f.status}"; cancel it first.`,
    });
  }
  if (f.billingLineCount > 0) {
    out.push({
      code: 'on_invoice_or_settlement',
      message:
        'The order was on an invoice or settlement (including removed lines), so it must stay for the financial history.',
    });
  }
  if (f.codStatus === 'paid_out' || f.codStatus === 'settled' || f.codCredited) {
    out.push({
      code: 'cod_paid_or_settled',
      message: 'Its COD was paid out, credited or settled, so it must stay for the financial history.',
    });
  }
  if (f.returnCount > 0) {
    out.push({ code: 'has_return', message: 'The order has a return, so it must stay for the return history.' });
  }
  if (f.liveShipmentAwbs.length > 0) {
    const awbs = f.liveShipmentAwbs.filter(Boolean);
    out.push({
      code: 'live_carrier_shipment',
      message:
        `The order still has a live carrier shipment${awbs.length ? ` (${awbs.join(', ')})` : ''}. ` +
        'Cancel the shipment with the carrier first.',
    });
  }
  if (!stockFullyRestored(f.stockMovements)) {
    out.push({
      code: 'stock_not_restored',
      message:
        'Stock was taken from the warehouse for this order and not fully put back, so the stock history must stay.',
    });
  }
  return out;
}
