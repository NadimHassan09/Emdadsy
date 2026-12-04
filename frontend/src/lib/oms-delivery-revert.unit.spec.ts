import { describe, expect, it } from 'vitest';

import { deliveryRevertBlock } from './oms-delivery-revert';

describe('M1-02 delivery revert block (admin order page)', () => {
  it('blocks while the COD is Available (legacy "collected")', () => {
    expect(deliveryRevertBlock('collected')).toMatch(/Move the COD back to Pending first/);
  });

  it('blocks a paid out or settled COD', () => {
    expect(deliveryRevertBlock('remitted')).toMatch(/paid out/i);
    expect(deliveryRevertBlock('settled')).toMatch(/settled/i);
  });

  it('allows a Pending COD or an order without an active COD', () => {
    expect(deliveryRevertBlock('pending')).toBeNull();
    expect(deliveryRevertBlock(null)).toBeNull();
    expect(deliveryRevertBlock(undefined)).toBeNull();
  });
});
