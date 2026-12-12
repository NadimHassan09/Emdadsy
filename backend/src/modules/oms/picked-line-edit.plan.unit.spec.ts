/**
 * Owner 2026-12-11, option A: products change after picking = reservation change + staff instructions.
 */
import { Prisma } from '@prisma/client';

import { planPickedEdit } from './picked-line-edit.plan';

const d = (v: number) => new Prisma.Decimal(v);
const t = (s: number) => new Date(1_700_000_000_000 + s * 1000);

const current = [
  { lineId: 'l1', productId: 'p1', qty: d(3) },
  { lineId: 'l2', productId: 'p2', qty: d(2) },
];
const reservations = [
  { id: 'r1', lineId: 'l1', productId: 'p1', locationId: 'A-01', lotId: 'LOT-OLD', quantity: d(2), createdAt: t(1) },
  { id: 'r2', lineId: 'l1', productId: 'p1', locationId: 'A-02', lotId: 'LOT-NEW', quantity: d(1), createdAt: t(2) },
  { id: 'r3', lineId: 'l2', productId: 'p2', locationId: 'B-01', lotId: null, quantity: d(2), createdAt: t(1) },
];

describe('planPickedEdit', () => {
  it('nothing changes when the quantities are the same', () => {
    const plan = planPickedEdit(current, reservations, [{ productId: 'p1', qty: d(3) }, { productId: 'p2', qty: d(2) }], new Map());
    expect(plan).toEqual({ releases: [], takes: [], shortages: [], changes: [] });
  });

  it('fewer units: releases the newest reservation first and says where to put them back', () => {
    const plan = planPickedEdit(current, reservations, [{ productId: 'p1', qty: d(1) }, { productId: 'p2', qty: d(2) }], new Map());
    expect(plan.releases).toEqual([
      { reservationId: 'r2', productId: 'p1', locationId: 'A-02', lotId: 'LOT-NEW', quantity: d(1), remaining: d(0) },
      { reservationId: 'r1', productId: 'p1', locationId: 'A-01', lotId: 'LOT-OLD', quantity: d(1), remaining: d(1) },
    ]);
    expect(plan.takes).toEqual([]);
    expect(plan.changes).toEqual([{ productId: 'p1', before: d(3), after: d(1) }]);
  });

  it('a removed product releases all its reservations', () => {
    const plan = planPickedEdit(current, reservations, [{ productId: 'p1', qty: d(3) }], new Map());
    expect(plan.releases).toEqual([
      { reservationId: 'r3', productId: 'p2', locationId: 'B-01', lotId: null, quantity: d(2), remaining: d(0) },
    ]);
  });

  it('more units: the bin already used first, then oldest expiry; says where to take them from', () => {
    const candidates = new Map([
      ['p1', [
        { locationId: 'C-09', lotId: 'LOT-OLDEST', available: d(1) },
        { locationId: 'A-02', lotId: 'LOT-NEW', available: d(1) },
        { locationId: 'D-01', lotId: 'LOT-X', available: d(5) },
      ]],
    ]);
    const plan = planPickedEdit(current, reservations, [{ productId: 'p1', qty: d(6) }, { productId: 'p2', qty: d(2) }], candidates);
    expect(plan.takes).toEqual([
      { productId: 'p1', locationId: 'A-02', lotId: 'LOT-NEW', quantity: d(1) },
      { productId: 'p1', locationId: 'C-09', lotId: 'LOT-OLDEST', quantity: d(1) },
      { productId: 'p1', locationId: 'D-01', lotId: 'LOT-X', quantity: d(1) },
    ]);
    expect(plan.shortages).toEqual([]);
  });

  it('a new product is reserved from stock', () => {
    const candidates = new Map([['p3', [{ locationId: 'E-01', lotId: null, available: d(10) }]]]);
    const plan = planPickedEdit(current, reservations, [
      { productId: 'p1', qty: d(3) },
      { productId: 'p2', qty: d(2) },
      { productId: 'p3', qty: d(4) },
    ], candidates);
    expect(plan.takes).toEqual([{ productId: 'p3', locationId: 'E-01', lotId: null, quantity: d(4) }]);
    expect(plan.changes).toEqual([{ productId: 'p3', before: d(0), after: d(4) }]);
  });

  it('not enough free stock is reported as a shortage (nothing may be saved)', () => {
    const candidates = new Map([['p2', [{ locationId: 'B-01', lotId: null, available: d(1) }]]]);
    const plan = planPickedEdit(current, reservations, [{ productId: 'p1', qty: d(3) }, { productId: 'p2', qty: d(5) }], candidates);
    expect(plan.shortages).toEqual([{ productId: 'p2', missing: d(2), available: d(1) }]);
  });
});
