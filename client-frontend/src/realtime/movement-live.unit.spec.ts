/** Owner 2026-12-11: staff adding or deleting a movement entry refreshes the client's open movement card. */
import { describe, expect, it } from 'vitest';

import { CLIENT_MODULE_QUERY_KEYS } from './module-query-map';

describe('Owner 2026-12-11 live shipment movement (client)', () => {
  it('the oms module (bumped by every OMS order event) refreshes the movement card and the order timeline', () => {
    expect(CLIENT_MODULE_QUERY_KEYS.oms).toContainEqual(['client-oms-shipping-movement']);
    // The timeline query (['client', 'ecommerce-orders', id, 'timeline']) is under this prefix.
    expect(CLIENT_MODULE_QUERY_KEYS.oms).toContainEqual(['client', 'ecommerce-orders']);
  });
});
