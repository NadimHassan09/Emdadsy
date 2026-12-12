import { useMemo, useRef } from 'react';

/**
 * Orders the open Bulk Shipping window keeps: the ones it opened with that are still selected, each with
 * its freshest data. Owner 2026-12-12: after Send Shipment an order's stage becomes "Waiting for shipping
 * confirmation", so the page's "Shipping details" filter dropped it and the window emptied; staff then had
 * to open the outbound order to confirm. It now stays until the window closes, for "Confirm Shipping as Complete".
 */
export function openWindowOrders<T extends { id: string }>(
  openedWith: readonly T[],
  fresh: readonly T[],
  selectedIds: ReadonlySet<string>,
): T[] {
  const byId = new Map(fresh.map((o) => [o.id, o]));
  return openedWith.filter((o) => selectedIds.has(o.id)).map((o) => byId.get(o.id) ?? o);
}

/** While `open`, the orders the window opened with (see openWindowOrders); while closed, `eligible`. */
export function useBulkShippingWindowOrders<T extends { id: string }>(
  open: boolean,
  eligible: T[],
  fresh: readonly T[],
  selectedIds: ReadonlySet<string>,
): T[] {
  const openedWith = useRef<T[] | null>(null);
  if (!open) openedWith.current = null;
  else if (!openedWith.current) openedWith.current = eligible;
  const snapshot = openedWith.current;
  return useMemo(
    () => (snapshot ? openWindowOrders(snapshot, fresh, selectedIds) : eligible),
    [snapshot, fresh, selectedIds, eligible],
  );
}
