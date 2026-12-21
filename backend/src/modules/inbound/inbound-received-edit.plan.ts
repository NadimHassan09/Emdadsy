import { Prisma } from '@prisma/client';

type D = Prisma.Decimal;

/** Where units of one product of an inbound order are now, oldest movement first. */
export interface ReceivedPosition {
  locationId: string;
  lotId: string | null;
  quantity: D;
}

/**
 * Follows the stock history of one inbound order: received units enter a bin, putaway moves them, a
 * correction takes them out. What is left per bin and lot is where this order's units were last put.
 */
export function receivedPositions(
  rows: Array<{ fromLocationId: string | null; toLocationId: string | null; lotId: string | null; quantity: D }>,
): ReceivedPosition[] {
  const net = new Map<string, ReceivedPosition>();
  const add = (locationId: string, lotId: string | null, q: D) => {
    const key = `${locationId}:${lotId ?? ''}`;
    const quantity = (net.get(key)?.quantity ?? new Prisma.Decimal(0)).plus(q);
    net.delete(key); // the latest touched bin goes last
    net.set(key, { locationId, lotId, quantity });
  };
  for (const r of rows) {
    if (r.fromLocationId) add(r.fromLocationId, r.lotId, r.quantity.negated());
    if (r.toLocationId) add(r.toLocationId, r.lotId, r.quantity);
  }
  return [...net.values()].filter((p) => p.quantity.greaterThan(0));
}

/**
 * Takes `qty` units back out of those bins, the last one first, never more than is still free there.
 * `missing` > 0 means some of the received units were already used, moved or reserved.
 */
export function planReceivedDecrease(
  positions: ReceivedPosition[],
  freeAt: (p: ReceivedPosition) => D,
  qty: D,
): { moves: ReceivedPosition[]; missing: D } {
  let left = qty;
  const moves: ReceivedPosition[] = [];
  for (const p of [...positions].reverse()) {
    const take = Prisma.Decimal.min(left, p.quantity, Prisma.Decimal.max(freeAt(p), 0));
    if (take.greaterThan(0)) {
      moves.push({ ...p, quantity: take });
      left = left.minus(take);
    }
  }
  return { moves, missing: left };
}

/** The putaway split of a plan line after its quantity changed: the last bins give or take the difference. */
export function resplitPutaway(
  putaway: Array<{ locationId: string; qty: number }>,
  total: number,
): Array<{ locationId: string; qty: number }> {
  const out = putaway.map((p) => ({ ...p }));
  let diff = new Prisma.Decimal(total).minus(out.reduce((t, p) => t.plus(p.qty), new Prisma.Decimal(0)));
  for (let i = out.length - 1; i >= 0 && !diff.isZero(); i -= 1) {
    const next = Prisma.Decimal.max(new Prisma.Decimal(out[i].qty).plus(diff), 0);
    diff = diff.minus(next.minus(out[i].qty));
    out[i].qty = next.toNumber();
  }
  return out.filter((p) => p.qty > 0);
}
