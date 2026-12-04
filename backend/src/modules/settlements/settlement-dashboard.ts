/**
 * Milestone 11: the finance dashboard figures (FIN-0121, D-102) and the client notification on Issued
 * and Settled (Q-36, D-104).
 */
import { Prisma, Settlement } from '@prisma/client';

import { presentNet } from './settlement-rules';

type Dec = Prisma.Decimal | null;
const money = (d: Dec) => new Prisma.Decimal(d ?? 0).toFixed(2);

export type CodBucketRow = { bucket: string; n: bigint; amount: Dec };
export type OpenRow = { status: string; n: bigint; n_client: bigint; n_emdad: bigint; owes_client: Dec; owes_emdad: Dec; subscription: Dec; adjustments: Dec };

/**
 * Each figure is one bucket, so nothing is counted twice:
 *  - availableUnsettledCod: Available COD on no open settlement;
 *  - codOnOpenSettlements: Available COD already on a Draft or Issued line (counted with it);
 *  - pendingCod: never added to Available (R-110).
 * "Emdad owes clients" / "clients owe Emdad" are the Issued settlements by the sign of their net.
 * No carried-forward amounts exist (Q-19, FIN-0103).
 */
export function buildDashboard(
  cod: CodBucketRow[],
  open: OpenRow[],
  rows: Array<Settlement & { company: { id: string; name: string } }>,
) {
  const bucket = (b: string) => cod.find((r) => r.bucket === b);
  const st = (s: string) => open.find((r) => r.status === s);
  const issued = st('issued');
  const draft = st('draft');
  const both = (pick: (r: OpenRow) => Dec) =>
    new Prisma.Decimal(pick(issued ?? ({} as OpenRow)) ?? 0).plus(pick(draft ?? ({} as OpenRow)) ?? 0);
  return {
    emdadOwesClients: { amount: money(issued?.owes_client ?? null), count: Number(issued?.n_client ?? 0) },
    clientsOweEmdad: { amount: money(issued?.owes_emdad ?? null), count: Number(issued?.n_emdad ?? 0) },
    availableUnsettledCod: { amount: money(bucket('available')?.amount ?? null), count: Number(bucket('available')?.n ?? 0) },
    codOnOpenSettlements: { amount: money(bucket('on_open')?.amount ?? null), count: Number(bucket('on_open')?.n ?? 0) },
    pendingCod: { amount: money(bucket('pending')?.amount ?? null), count: Number(bucket('pending')?.n ?? 0) },
    /** Subscription charges on Draft and Issued settlements, not settled yet. */
    unsettledSubscriptions: { amount: both((r) => r.subscription).toFixed(2) },
    /** Custom and correction lines on Draft and Issued settlements (client view sign). */
    openAdjustments: { amount: both((r) => r.adjustments).toFixed(2) },
    carriedForward: null,
    drafts: Number(draft?.n ?? 0),
    issued: Number(issued?.n ?? 0),
    open: rows.map((s) => ({
      id: s.id,
      number: s.number,
      status: s.status,
      company: s.company,
      codTotal: s.codTotal.toFixed(2),
      chargesTotal: s.chargesTotal.toFixed(2),
      adjustmentsTotal: s.adjustmentsTotal.toFixed(2),
      adminAmount: presentNet(s.net, 'admin').toFixed(2),
    })),
  };
}

export const SETTLEMENT_NOTIFICATION_TYPES = { issued: 'settlement_issued', settled: 'settlement_settled' } as const;

/** Q-36: one in-app notification to the client company, written with the status change. */
export async function notifyClient(
  tx: Prisma.TransactionClient,
  s: { id: string; companyId: string; number: string },
  kind: 'issued' | 'settled',
  net: Prisma.Decimal,
  paymentReference?: string,
) {
  const v = presentNet(net, 'client');
  const amount = v.abs().toFixed(2);
  const result = v.isZero() ? 'nothing is owed' : v.isPositive() ? `Emdad owes you $${amount}` : `you owe Emdad $${amount}`;
  await tx.notification.create({
    data: {
      companyId: s.companyId,
      type: SETTLEMENT_NOTIFICATION_TYPES[kind],
      title: kind === 'issued' ? `Settlement ${s.number} issued` : `Settlement ${s.number} settled`,
      body:
        kind === 'issued'
          ? `Settlement ${s.number} is ready to review: ${result}.`
          : `Settlement ${s.number} is settled (payment reference ${paymentReference ?? '—'}): ${result}.`,
      referenceType: 'settlement',
      referenceId: s.id,
    },
  });
}
