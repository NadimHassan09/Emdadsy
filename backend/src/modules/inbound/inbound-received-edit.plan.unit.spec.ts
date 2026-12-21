/** D-151: correcting the quantity of an inbound order that was already received (pure rules). */
import { Prisma } from '@prisma/client';

import { planReceivedDecrease, receivedPositions, resplitPutaway } from './inbound-received-edit.plan';

const D = (v: number) => new Prisma.Decimal(v);
const row = (from: string | null, to: string | null, quantity: number) => ({ fromLocationId: from, toLocationId: to, lotId: null, quantity: D(quantity) });
const short = (rows: Array<{ locationId: string; quantity: Prisma.Decimal }>) => rows.map((r) => [r.locationId, r.quantity.toNumber()]);

describe('(D-151) received inbound quantities', () => {
  const history = [row(null, 'dock', 10), row('dock', 'A', 6), row('dock', 'B', 4)];

  it('follows the units from the dock to their bins', () => {
    expect(short(receivedPositions(history))).toEqual([['A', 6], ['B', 4]]);
    expect(short(receivedPositions([...history, row('B', null, 4)]))).toEqual([['A', 6]]);
  });

  it('takes the last bin first, only what is free, and says what is missing', () => {
    const positions = receivedPositions(history);
    const all = planReceivedDecrease(positions, () => D(99), D(5));
    expect([short(all.moves), all.missing.toNumber()]).toEqual([[['B', 4], ['A', 1]], 0]);
    const used = planReceivedDecrease(positions, (p) => D(p.locationId === 'A' ? 2 : 0), D(5));
    expect([short(used.moves), used.missing.toNumber()]).toEqual([[['A', 2]], 3]);
  });

  it('the putaway plan follows the new total', () => {
    const split = [{ locationId: 'A', qty: 6 }, { locationId: 'B', qty: 4 }];
    expect(resplitPutaway(split, 12)).toEqual([{ locationId: 'A', qty: 6 }, { locationId: 'B', qty: 6 }]);
    expect(resplitPutaway(split, 5)).toEqual([{ locationId: 'A', qty: 5 }]);
  });
});
