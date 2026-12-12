// @vitest-environment jsdom
/**
 * Owner 2026-12-12: after Send Shipment the order left the Bulk Shipping window (its stage moved to
 * "Waiting for shipping confirmation"), so staff could not press "Confirm Shipping as Complete" there.
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { openWindowOrders, useBulkShippingWindowOrders } from './bulk-shipping-eligibility';

type O = { id: string; stage: string };
const o = (id: string, stage = 'shipping_details'): O => ({ id, stage });

describe('openWindowOrders', () => {
  it('keeps a sent order (now waiting for confirmation) with its fresh data', () => {
    const opened = [o('a'), o('b')];
    const fresh = [o('a', 'shipping_confirmation'), o('b')];
    expect(openWindowOrders(opened, fresh, new Set(['a', 'b']))).toEqual([o('a', 'shipping_confirmation'), o('b')]);
  });

  it('keeps an order that left the page list (e.g. a stage tab is active)', () => {
    expect(openWindowOrders([o('a')], [], new Set(['a']))).toEqual([o('a')]);
  });

  it('drops orders removed from the selection (the ✕ in the window) and never adds new ones', () => {
    expect(openWindowOrders([o('a'), o('b')], [o('a'), o('b'), o('z')], new Set(['b', 'z']))).toEqual([o('b')]);
  });
});

describe('useBulkShippingWindowOrders', () => {
  it('passes eligible orders while closed, and keeps the opened ones until it closes', () => {
    const ids = new Set(['a', 'b']);
    const { result, rerender } = renderHook(
      ({ open, eligible, fresh }: { open: boolean; eligible: O[]; fresh: O[] }) =>
        useBulkShippingWindowOrders(open, eligible, fresh, ids),
      { initialProps: { open: false, eligible: [o('a'), o('b')], fresh: [o('a'), o('b')] } },
    );
    expect(result.current.map((x) => x.id)).toEqual(['a', 'b']);

    rerender({ open: true, eligible: [o('a'), o('b')], fresh: [o('a'), o('b')] });
    // Both sent: the page's "Shipping details" filter is now empty, the window keeps them.
    rerender({ open: true, eligible: [], fresh: [o('a', 'shipping_confirmation'), o('b', 'shipping_confirmation')] });
    expect(result.current).toEqual([o('a', 'shipping_confirmation'), o('b', 'shipping_confirmation')]);

    rerender({ open: false, eligible: [], fresh: [o('a', 'shipping_confirmation'), o('b', 'shipping_confirmation')] });
    expect(result.current).toEqual([]);
  });
});
