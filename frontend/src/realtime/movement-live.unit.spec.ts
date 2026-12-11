/** Owner 2026-12-11: staff adding or deleting a movement entry refreshes every open movement card. */
import { describe, expect, it } from 'vitest';

import { ADMIN_MODULE_QUERY_KEYS } from './module-query-map';

describe('Owner 2026-12-11 live shipment movement (admin)', () => {
  it('the oms module (bumped by every OMS order event) refreshes the movement card query', () => {
    expect(ADMIN_MODULE_QUERY_KEYS.oms).toContainEqual(['oms-shipping-movement']);
  });
});
