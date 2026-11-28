import { OutboundOrderStatus as S } from '@prisma/client';
import { outboundStatusForOmsTerminal as f } from './oms-outbound-terminal-sync';

describe('outboundStatusForOmsTerminal (D-048)', () => {
  it('delivered moves shipped/out_for_delivery outbound to delivered', () => {
    expect(f('delivered', S.shipped)).toBe(S.delivered);
    expect(f('delivered', S.out_for_delivery)).toBe(S.delivered);
    expect(f('delivered', S.cancelled)).toBeNull();
    expect(f('delivered', S.delivered)).toBeNull();
  });
  it('returned never leaves outbound shipped', () => {
    expect(f('returned', S.shipped)).toBe(S.returned);
    expect(f('returned', S.delivered)).toBe(S.returned);
    expect(f('returned', S.returned)).toBeNull();
  });
  it('delivery revert restores shipped only from delivered', () => {
    expect(f('delivery_reverted', S.delivered)).toBe(S.shipped);
    expect(f('delivery_reverted', S.returned)).toBeNull();
  });
});
