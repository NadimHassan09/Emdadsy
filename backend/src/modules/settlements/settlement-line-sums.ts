/** What a list of settlements needs of their lines, in one question to the database, however many there are. */
import { Prisma } from '@prisma/client';

import { type LineCount, withoutFreeDollars } from './settlement-parts';

type SumRow = { id: string; company: string | null; lira: bigint; dollars: bigint; dollars_with_money: bigint; charges_usd: Prisma.Decimal | null };
export type LineSums = {
  company: string;
  count: LineCount;
  /** D-188: Emdad's fees on the lira lines, in dollars. Only for a person who may read them (`canSeeDollars`). */
  chargesUsd: Prisma.Decimal;
};

/**
 * One row per settlement, also without lines. The dollars are those of `feesInDollars`: the exact price where there is
 * one, else the lira at the settlement's own rate, each rounded, so a list says what the page of the settlement says.
 */
export async function settlementLineSums(tx: Prisma.TransactionClient, ids: string[]): Promise<Map<string, LineSums>> {
  if (!ids.length) return new Map();
  const usd = (fee: Prisma.Sql, price?: Prisma.Sql) => {
    const atRate = Prisma.sql`ROUND(${fee} / s.new_syp_per_usd, 2)`;
    return price ? Prisma.sql`COALESCE(${price}, ${atRate})` : atRate;
  };
  const rows = await tx.$queryRaw<SumRow[]>`
    SELECT s.id, c.name AS company,
           COUNT(l.id) FILTER (WHERE l.currency = 'SYP_NEW') AS lira,
           COUNT(l.id) FILTER (WHERE l.currency = 'USD') AS dollars,
           COUNT(l.id) FILTER (WHERE l.currency = 'USD' AND (l.cod_amount <> 0 OR l.fulfillment_fee <> 0 OR l.shipping_fee <> 0
             OR l.cod_fee <> 0 OR l.subscription_fee <> 0 OR l.adjustment <> 0 OR l.net <> 0)) AS dollars_with_money,
           SUM(${usd(Prisma.sql`l.cod_fee`)} + ${usd(Prisma.sql`l.shipping_fee`, Prisma.sql`l.shipping_fee_usd`)}
             + ${usd(Prisma.sql`l.fulfillment_fee`, Prisma.sql`l.fulfillment_fee_usd`)}
             + ${usd(Prisma.sql`l.subscription_fee`, Prisma.sql`l.subscription_fee_usd`)}) FILTER (WHERE l.currency = 'SYP_NEW') AS charges_usd
    FROM settlements s
    LEFT JOIN companies c ON c.id = s.company_id
    LEFT JOIN settlement_lines l ON l.settlement_id = s.id AND l.removed_at IS NULL
    WHERE s.id = ANY(${ids}::uuid[])
    GROUP BY s.id, c.name`;
  return new Map(
    rows.map((r) => [
      r.id,
      {
        company: r.company ?? '',
        count: withoutFreeDollars({ SYP_NEW: Number(r.lira), USD: Number(r.dollars) }, Number(r.dollars_with_money) > 0),
        chargesUsd: new Prisma.Decimal(r.charges_usd ?? 0),
      },
    ]),
  );
}
