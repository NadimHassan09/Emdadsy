/**
 * Owner 2026-12-19: a batch is only a label on a set of orders in the OMS orders table. It never
 * controls them: the orders of one batch can be at any status, and an order can be in several batches.
 * The ID (BATCH-1012) is automatic; the name is optional.
 */
export type OmsOrderBatch = {
  id: string;
  batchNumber: string;
  name: string | null;
  /** Orders of this batch that match the current filters (the group can continue on other pages). */
  matchingCount: number;
};

export function omsBatchLabel(batch: { batchNumber: string; name?: string | null }): string {
  const name = batch.name?.trim();
  return name ? `${batch.batchNumber} · ${name}` : batch.batchNumber;
}

type WithBatches = { batches?: OmsOrderBatch[] };

/** The batches of these orders, each with how many of them it holds, in the order first met. */
export function batchesOf(orders: WithBatches[]): Array<{ batch: OmsOrderBatch; count: number }> {
  const found = new Map<string, { batch: OmsOrderBatch; count: number }>();
  for (const o of orders)
    for (const batch of o.batches ?? []) {
      const entry = found.get(batch.id);
      if (entry) entry.count += 1;
      else found.set(batch.id, { batch, count: 1 });
    }
  return [...found.values()];
}

/** The batches every one of these orders is in. */
export function sharedBatches(orders: WithBatches[]): OmsOrderBatch[] {
  return batchesOf(orders)
    .filter((b) => b.count === orders.length)
    .map((b) => b.batch);
}

/** Grouped by batch, an order in several batches is on the page more than once: keep each order once. */
export function uniqueOrders<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.id) && Boolean(seen.add(r.id)));
}
