/**
 * Milestone 10 part A: the only places a settlement touches a COD (lock and settle hooks).
 * Kept out of cod-lifecycle on purpose (Milestone 6 changes that file in parallel).
 */
import { Prisma } from '@prisma/client';

import { InvalidStateException } from '../../common/errors/domain-exceptions';

type Tx = Prisma.TransactionClient | { settlementLine: Prisma.TransactionClient['settlementLine'] };

/** The Draft or Issued settlement a COD is on (a line that is not removed), if any. */
export async function openSettlementForCod(
  tx: Tx,
  codRecordId: string,
): Promise<{ id: string; number: string; status: 'draft' | 'issued' } | null> {
  const line = await tx.settlementLine.findFirst({
    where: { codRecordId, removedAt: null, settlement: { status: { in: ['draft', 'issued'] } } },
    select: { settlement: { select: { id: true, number: true, status: true } } },
  });
  if (!line) return null;
  return line.settlement as { id: string; number: string; status: 'draft' | 'issued' };
}

/**
 * FIN-0106 (D-011): Available -> Pending is refused while the COD is on a Draft or Issued
 * settlement; the admin first removes the line, then changes the COD.
 */
export async function assertCodMayLeaveAvailable(tx: Tx, codRecordId: string): Promise<void> {
  const s = await openSettlementForCod(tx, codRecordId);
  if (!s) return;
  throw new InvalidStateException(
    `This COD is on settlement ${s.number} (${s.status}). Remove it from that settlement first, then change it to Pending. / ` +
      `هذا التحصيل ضمن التسوية ${s.number}. أزله من التسوية أولاً ثم غيّره إلى "معلق".`,
  );
}

/**
 * Q-04: a manual amount correction is refused while the COD is on an Issued settlement (the client
 * already sees it); the change is made as a correction line instead. Settled CODs are refused by the
 * lock (D-010). On a Draft it is allowed and the draft line is refreshed (FIN-0104).
 */
export async function assertCodMayBeCorrected(tx: Tx, codRecordId: string): Promise<void> {
  const s = await openSettlementForCod(tx, codRecordId);
  if (!s || s.status !== 'issued') return;
  throw new InvalidStateException(
    `This COD is on the issued settlement ${s.number}. Correct it with a line on that settlement instead. / ` +
      `هذا التحصيل ضمن التسوية الصادرة ${s.number}. صحّحه بسطر في التسوية بدلاً من ذلك.`,
  );
}
