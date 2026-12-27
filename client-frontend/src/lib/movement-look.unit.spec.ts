/**
 * The icon and colour of every step the client API sends (`styleKey`, never with a carrier prefix, D-141). The table is
 * in the JavaScript a client can read, so its keys name no carrier.
 */
import { describe, expect, it } from 'vitest';

import { MOVEMENT_STYLES, movementStyle } from '../../../shared/design-system-next/lib/movement-style';

describe('client movement cards keep their look', () => {
  it.each([
    ['arrived_departure_centre', 'teal', 'fa-building-flag'],
    ['arrived_delivery_city', 'sky', 'fa-city'],
    ['arrived_delivery_point', 'sky', 'fa-location-dot'],
    ['en_route', 'blue', 'fa-truck-fast'],
    ['in_transit', 'blue', 'fa-truck-fast'],
    ['out_for_delivery', 'violet', 'fa-truck'],
    ['delivery_contact', 'teal', 'fa-phone'],
    ['delivered', 'emerald', 'fa-circle-check'],
    ['delivery_failed', 'red', 'fa-circle-xmark'],
    ['return_created', 'orange', 'fa-rotate-left'],
    ['returning_to_sender', 'orange', 'fa-rotate-left'],
    ['returned_to_sender', 'orange', 'fa-box'],
    ['returned', 'orange', 'fa-box'],
    ['returned_to_warehouse', 'orange', 'fa-warehouse'],
    ['shipment_stopped_return', 'orange', 'fa-hand'],
    ['cancelled', 'rose', 'fa-ban'],
    ['shipment_update', 'slate', 'fa-circle-info'],
    ['something_new', 'slate', 'fa-circle-info'],
  ])('%s: %s, %s', (key, tone, icon) => {
    expect(movementStyle(key)).toEqual({ tone, icon });
  });

  it('no key names a carrier', () => {
    expect(Object.keys(MOVEMENT_STYLES).filter((k) => /babel|sila|sena|fatih|joud/i.test(k))).toEqual([]);
  });
});
