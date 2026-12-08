/**
 * The settlement as the client may see it, for the copy staff print for them: an allow-list of header
 * fields plus the client statement. No carrier cost, margin, rule snapshot or staff ids.
 */
import { Prisma } from '@prisma/client';

import type { LineDetails } from './settlement-line-details';
import { presentNet, whoOwes } from './settlement-rules';
import { buildStatement, type StatementLineInput } from './settlement-statement';

export function buildClientCopy(
  s: {
    id: string;
    number: string;
    status: string;
    periodFrom: Date | null;
    periodTo: Date | null;
    paymentReference: string | null;
    net: Prisma.Decimal;
    company: { id: string; name: string };
    lines: StatementLineInput[];
  },
  details?: Map<string, LineDetails>,
) {
  return {
    id: s.id,
    number: s.number,
    status: s.status,
    periodFrom: s.periodFrom,
    periodTo: s.periodTo,
    paymentReference: s.paymentReference,
    company: { id: s.company.id, name: s.company.name },
    /** Client sign: + = Emdad owes the client. */
    net: presentNet(s.net, 'client').toFixed(2),
    whoOwes: whoOwes(s.net),
    statement: buildStatement(s.lines, 'client', details),
  };
}
