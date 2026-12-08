import { OutboundOrderStatus, Prisma } from '@prisma/client';

/**
 * Some databases carry an `outbound_order_status` value that the Prisma enum does not know
 * (`waiting_for_confirmation`). Prisma throws "Value ... not found in enum" when a query returns such a
 * row's `status`. These helpers read the status as text and map an unknown value to a safe display
 * (`draft`) so cross-row reads never crash. The value is deliberately NOT added to Prisma, and the OMS
 * `waiting_for_confirmation` status is a different, valid enum that this file does not touch.
 */

type RawDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

const KNOWN_STATUSES: readonly string[] = Object.values(OutboundOrderStatus);

/** Safe display value for an outbound status read as text. */
export function normalizeOutboundStatus(raw: string | null | undefined): OutboundOrderStatus {
  return raw && KNOWN_STATUSES.includes(raw) ? (raw as OutboundOrderStatus) : OutboundOrderStatus.draft;
}

/** Every scalar column except `status`, for `select`, so Prisma never decodes the enum. */
export const OUTBOUND_SCALARS_WITHOUT_STATUS = Object.fromEntries(
  Object.keys(Prisma.OutboundOrderScalarFieldEnum)
    .filter((k) => k !== 'status')
    .map((k) => [k, true]),
) as Record<string, true>;

/** Ids of outbound orders whose status text is not a value the Prisma enum knows. */
export async function unknownStatusOutboundIds(db: RawDb): Promise<string[]> {
  const rows = await db.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id::text AS id FROM outbound_orders WHERE status::text NOT IN (${Prisma.join(
      KNOWN_STATUSES as string[],
    )})`,
  );
  return rows.map((r) => r.id);
}

/**
 * Where-fragment for cross-row reads that still select `status`: skips orders with an unknown status
 * instead of crashing. Empty when there are none (the normal case).
 */
export async function outboundKnownStatusWhere(db: RawDb): Promise<Prisma.OutboundOrderWhereInput> {
  const bad = await unknownStatusOutboundIds(db);
  return bad.length ? { id: { notIn: bad } } : {};
}

/** Statuses (as safe enum values) for the given order ids, read as text. */
export async function loadOutboundStatuses(
  db: RawDb,
  ids: string[],
): Promise<Map<string, OutboundOrderStatus>> {
  const out = new Map<string, OutboundOrderStatus>();
  if (!ids.length) return out;
  const rows = await db.$queryRaw<Array<{ id: string; status: string }>>(
    Prisma.sql`SELECT id::text AS id, status::text AS status FROM outbound_orders WHERE id IN (${Prisma.join(
      ids.map((id) => Prisma.sql`${id}::uuid`),
    )})`,
  );
  for (const r of rows) out.set(r.id, normalizeOutboundStatus(r.status));
  return out;
}

/** Adds the safe `status` to rows that were selected without it. */
export async function withSafeOutboundStatus<T extends { id: string }>(
  db: RawDb,
  rows: T[],
): Promise<Array<T & { status: OutboundOrderStatus }>> {
  const statuses = await loadOutboundStatuses(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({ ...r, status: statuses.get(r.id) ?? OutboundOrderStatus.draft }));
}

/**
 * Status counts for a where-clause, tolerant of unknown values: known statuses come from `groupBy`
 * (orders with an unknown status excluded), the unknown ones are counted as `draft`.
 */
export async function safeOutboundStatusCounts(
  db: Prisma.TransactionClient,
  where: Prisma.OutboundOrderWhereInput,
): Promise<Record<string, number>> {
  const bad = await unknownStatusOutboundIds(db);
  const groups = await db.outboundOrder.groupBy({
    by: ['status'],
    where: bad.length ? { AND: [where, { id: { notIn: bad } }] } : where,
    _count: { id: true },
  });
  const counts: Record<string, number> = { all: 0 };
  for (const g of groups) {
    counts[g.status] = (counts[g.status] ?? 0) + g._count.id;
    counts.all += g._count.id;
  }
  if (bad.length) {
    const unknown = await db.outboundOrder.count({ where: { AND: [where, { id: { in: bad } }] } });
    if (unknown) {
      counts[OutboundOrderStatus.draft] = (counts[OutboundOrderStatus.draft] ?? 0) + unknown;
      counts.all += unknown;
    }
  }
  return counts;
}

const EXPORT_INCLUDE = {
  company: { select: { id: true, name: true } },
  lines: {
    orderBy: { lineNumber: 'asc' as const },
    select: {
      requestedQuantity: true,
      product: { select: { name: true, weightKg: true } },
    },
  },
} satisfies Prisma.OutboundOrderInclude;

/** Export rows (same shape as before) with the status read as text. */
export async function findExportRowsSafe(
  tx: Prisma.TransactionClient,
  args: {
    where: Prisma.OutboundOrderWhereInput;
    orderBy: Prisma.OutboundOrderOrderByWithRelationInput;
    take?: number;
  },
): Promise<Array<Prisma.OutboundOrderGetPayload<{ include: typeof EXPORT_INCLUDE }>>> {
  const rows = await tx.outboundOrder.findMany({
    ...args,
    select: { ...OUTBOUND_SCALARS_WITHOUT_STATUS, ...EXPORT_INCLUDE },
  });
  return (await withSafeOutboundStatus(tx, rows as unknown as Array<{ id: string }>)) as unknown as Array<
    Prisma.OutboundOrderGetPayload<{ include: typeof EXPORT_INCLUDE }>
  >;
}
