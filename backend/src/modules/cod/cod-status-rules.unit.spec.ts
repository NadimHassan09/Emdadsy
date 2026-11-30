/** COD status rules for the COD page (E2, E3, E4, E5). */
import { feature } from '../../test-support/feature';

const codRules = () => feature<any>('modules/cod/cod-status-rules');

const base = { orderStatus: 'delivered', heldBySettlement: null as string | null, via: 'cod_page' };

describe('COD page status changes', () => {
  it('E1 pending -> available on a delivered order is allowed', () => {
    expect(() => codRules().assertCodStatusChange({ ...base, from: 'pending', to: 'available' })).not.toThrow();
  });

  it('E1 available -> pending (undo a mistake) is allowed while no settlement holds it', () => {
    expect(() => codRules().assertCodStatusChange({ ...base, from: 'available', to: 'pending' })).not.toThrow();
  });

  it('E2 available -> paid_out from the COD page is refused', () => {
    const r = codRules();
    expect(() => r.assertCodStatusChange({ ...base, from: 'available', to: 'paid_out' })).toThrow(/settlement/i);
  });

  it('E3 paid_out -> anything from the COD page is refused', () => {
    const r = codRules();
    for (const to of ['available', 'pending']) {
      expect(() => r.assertCodStatusChange({ ...base, from: 'paid_out', to })).toThrow(/settlement/i);
    }
  });

  it('E4 a COD held by a settlement cannot change, and the error names the settlement', () => {
    const r = codRules();
    expect(() =>
      r.assertCodStatusChange({ ...base, from: 'available', to: 'pending', heldBySettlement: 'STL-000007' }),
    ).toThrow(/STL-000007/);
  });

  it('E5 pending -> available on an order that is not delivered is refused', () => {
    const r = codRules();
    for (const orderStatus of ['out_for_delivery', 'shipped', 'failed_delivery', 'returned']) {
      expect(() => r.assertCodStatusChange({ ...base, orderStatus, from: 'pending', to: 'available' })).toThrow(/deliver/i);
    }
  });

  it('the settlement itself may set paid_out and undo it on reverse', () => {
    const r = codRules();
    expect(() => r.assertCodStatusChange({ ...base, via: 'settlement', from: 'available', to: 'paid_out', heldBySettlement: 'STL-1' })).not.toThrow();
    expect(() => r.assertCodStatusChange({ ...base, via: 'settlement', from: 'paid_out', to: 'available', heldBySettlement: 'STL-1' })).not.toThrow();
  });

  it('returned is set by the return flow only, never from the COD page', () => {
    const r = codRules();
    expect(() => r.assertCodStatusChange({ ...base, from: 'pending', to: 'returned' })).toThrow(/return/i);
  });
});
