/**
 * The settlement as the client may see it, for the copy staff print for them: an allow-list of header
 * fields plus the client statement. No carrier cost, margin, rule snapshot, staff ids or exchange rate.
 * D-180: `parts` has a statement per currency. The single amounts are for dollars alone, as on the settlement (D-171).
 */
import { Prisma } from '@prisma/client';

import type { LineDetails } from './settlement-line-details';
import { presentNet, whoOwes } from './settlement-rules';
import { type PaperSettlement, type StatementLineInput, statementParts } from './settlement-statement';

export function buildClientCopy(
  s: PaperSettlement & {
    id: string;
    number: string;
    periodFrom: Date | null;
    periodTo: Date | null;
    net: Prisma.Decimal;
    company: { id: string; name: string };
    lines: StatementLineInput[];
  },
  details?: Map<string, LineDetails>,
) {
  const parts = statementParts(s, s.lines, 'client', details).map((p) => ({ ...p, net: p.statement.summary.net, whoOwes: p.statement.summary.whoOwes }));
  const dollarsAlone = parts.length === 1 && parts[0].currency === 'USD';
  return {
    id: s.id,
    number: s.number,
    status: s.status,
    periodFrom: s.periodFrom,
    periodTo: s.periodTo,
    paymentReference: s.paymentReference,
    company: { id: s.company.id, name: s.company.name },
    /** Client sign: + = Emdad owes the client. */
    net: dollarsAlone ? presentNet(s.net, 'client').toFixed(2) : null,
    whoOwes: dollarsAlone ? whoOwes(s.net) : null,
    statement: dollarsAlone ? parts[0].statement : null,
    parts,
  };
}
