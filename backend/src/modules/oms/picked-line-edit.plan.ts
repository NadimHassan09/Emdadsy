import { Prisma } from '@prisma/client';

/**
 * Owner 2026-12-11 (bulk shipping full edit, option A): products and quantities may change after
 * picking, until the shipment is sent. Picked stock is still RESERVED at its location and lot (it only
 * leaves stock at dispatch), so a change is a reservation change:
 *   - more units: reserve them (the bin already used for this product first, then oldest expiry);
 *   - fewer units / removed product: release reservations (newest first).
 * The staff get the matching "take from" / "put back to" instructions. Pure: no database here.
 */

type D = Prisma.Decimal;
const dec = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

export interface PickedLine {
  lineId: string;
  productId: string;
  qty: D;
}

export interface ActiveReservation {
  id: string;
  lineId: string | null;
  productId: string;
  locationId: string;
  lotId: string | null;
  quantity: D;
  createdAt: Date;
}

/** Stock that can still be reserved, oldest expiry first (as the FEFO finder returns it). */
export interface StockCandidate {
  locationId: string;
  lotId: string | null;
  available: D;
}

export interface PlannedPickedLine {
  productId: string;
  qty: D;
}

export interface PickedEditPlan {
  /** Reservations to shrink or release; `remaining` is what stays reserved (0 = released). */
  releases: Array<{ reservationId: string; productId: string; locationId: string; lotId: string | null; quantity: D; remaining: D }>;
  /** New reservations to make. */
  takes: Array<{ productId: string; locationId: string; lotId: string | null; quantity: D }>;
  /** Products without enough free stock: nothing may be saved. */
  shortages: Array<{ productId: string; missing: D; available: D }>;
  /** Quantity per product before and after. */
  changes: Array<{ productId: string; before: D; after: D }>;
}

export function planPickedEdit(
  current: PickedLine[],
  reservations: ActiveReservation[],
  planned: PlannedPickedLine[],
  candidates: Map<string, StockCandidate[]>,
): PickedEditPlan {
  const before = new Map<string, D>();
  for (const l of current) before.set(l.productId, (before.get(l.productId) ?? dec(0)).plus(l.qty));
  const after = new Map<string, D>();
  for (const p of planned) after.set(p.productId, (after.get(p.productId) ?? dec(0)).plus(p.qty));

  const plan: PickedEditPlan = { releases: [], takes: [], shortages: [], changes: [] };
  const products = [...new Set([...before.keys(), ...after.keys()])].sort();

  for (const productId of products) {
    const b = before.get(productId) ?? dec(0);
    const a = after.get(productId) ?? dec(0);
    if (b.equals(a)) continue;
    plan.changes.push({ productId, before: b, after: a });
    const own = reservations.filter((r) => r.productId === productId);

    if (a.lessThan(b)) {
      // Release the newest reservations first (the last units picked go back first).
      let toRelease = b.minus(a);
      const newestFirst = [...own].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime() || y.id.localeCompare(x.id));
      for (const r of newestFirst) {
        if (toRelease.lessThanOrEqualTo(0)) break;
        const take = Prisma.Decimal.min(toRelease, r.quantity);
        if (take.lessThanOrEqualTo(0)) continue;
        plan.releases.push({
          reservationId: r.id,
          productId,
          locationId: r.locationId,
          lotId: r.lotId,
          quantity: take,
          remaining: r.quantity.minus(take),
        });
        toRelease = toRelease.minus(take);
      }
      continue;
    }

    // More units: the bin and lot already used for this product first, then oldest expiry.
    let need = a.minus(b);
    const usedKeys = new Set(own.map((r) => `${r.locationId}:${r.lotId ?? ''}`));
    const list = [...(candidates.get(productId) ?? [])];
    const ordered = [
      ...list.filter((c) => usedKeys.has(`${c.locationId}:${c.lotId ?? ''}`)),
      ...list.filter((c) => !usedKeys.has(`${c.locationId}:${c.lotId ?? ''}`)),
    ];
    let free = dec(0);
    for (const c of ordered) free = free.plus(Prisma.Decimal.max(c.available, 0));
    for (const c of ordered) {
      if (need.lessThanOrEqualTo(0)) break;
      const take = Prisma.Decimal.min(need, c.available);
      if (take.lessThanOrEqualTo(0)) continue;
      plan.takes.push({ productId, locationId: c.locationId, lotId: c.lotId, quantity: take });
      need = need.minus(take);
    }
    if (need.greaterThan(0)) plan.shortages.push({ productId, missing: need, available: free });
  }
  return plan;
}

/** Units of the order that are out of stock now, oldest movement first. */
export interface TakenStock {
  productId: string;
  locationId: string;
  lotId: string | null;
  quantity: D;
}

/**
 * D-151: the same plan for an order that already left the warehouse, from what its dispatch really took.
 * Fewer units go back to the bins they came from (last one first), never more than was taken. An order
 * whose dispatch moved no stock (`taken` empty) moves none now either.
 */
export function planSentEdit(
  current: PlannedPickedLine[],
  planned: PlannedPickedLine[],
  taken: TakenStock[],
  candidates: Map<string, StockCandidate[]>,
): PickedEditPlan {
  const plan = planPickedEdit(
    current.map((c, i) => ({ lineId: String(i), productId: c.productId, qty: c.qty })),
    taken.map((t, i) => ({ id: `taken:${i}`, lineId: null, ...t, createdAt: new Date(i) })),
    planned,
    candidates,
  );
  return taken.length ? plan : { ...plan, takes: [], releases: [], shortages: [] };
}
