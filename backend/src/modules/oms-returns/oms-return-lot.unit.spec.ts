import { OmsReturnsService } from './oms-returns.service';

/** A return of a lot-tracked product finds the lot that was shipped (owner report, OMS-2026-00127). */
describe('OMS return lot of a shipped order', () => {
  const resolve = (prisma: unknown, productId: string, outboundId: string | null) =>
    (OmsReturnsService.prototype as unknown as {
      resolveLotFromOutbound: (p: string, o: string | null) => Promise<string | null>;
    }).resolveLotFromOutbound.call({ prisma }, productId, outboundId);

  const prisma = (lineLot: string | null, reservedLot: string | null, pickedLot: string | null) => ({
    outboundOrderLine: { findFirst: jest.fn().mockResolvedValue(lineLot ? { specificLotId: lineLot } : null) },
    stockReservation: { findFirst: jest.fn().mockResolvedValue(reservedLot ? { lotId: reservedLot } : null) },
    inventoryLedger: { findFirst: jest.fn().mockResolvedValue(pickedLot ? { lotId: pickedLot } : null) },
  });

  it('uses the picked lot from the ledger once the reservation is released', async () => {
    const db = prisma(null, null, 'lot-picked');
    await expect(resolve(db, 'p1', 'ob1')).resolves.toBe('lot-picked');
    expect(db.inventoryLedger.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ referenceId: 'ob1', productId: 'p1', movementType: 'outbound_pick' }),
      }),
    );
  });

  it('prefers the line lot, then the reservation; no outbound gives no lot', async () => {
    await expect(resolve(prisma('lot-line', 'lot-res', 'lot-picked'), 'p1', 'ob1')).resolves.toBe('lot-line');
    await expect(resolve(prisma(null, 'lot-res', 'lot-picked'), 'p1', 'ob1')).resolves.toBe('lot-res');
    await expect(resolve(prisma(null, null, null), 'p1', 'ob1')).resolves.toBeNull();
    await expect(resolve(prisma(null, null, 'x'), 'p1', null)).resolves.toBeNull();
  });
});
