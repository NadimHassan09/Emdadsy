import { Prisma } from '@prisma/client';

import { isLateCodLine } from './late-cod';

/**
 * Owner request (2026-12-07): the per-type settlement tables show what the client expects to see on a
 * line, like the client's own invoice sheet: the recipient (OMS orders only), the products and the order
 * status, next to the amounts. Display only: these facts are read from the source orders and never change
 * an amount, a fee or the net.
 */
export type LineDetails = {
  /** OMS orders only; inbound and outbound orders have no recipient on the statement. */
  recipient: string | null;
  /** "Product ×2, Other ×1". */
  products: string | null;
  /** The source order's status (raw enum value; the screens translate it). */
  orderStatus: string | null;
  /** P-007: OMS orders only, the delivery city. */
  city?: string | null;
  /** P-007: OMS orders only, to sort the client's PDF. Delivered or returned, whichever the order is. */
  doneAt?: Date | null;
  createdAt?: Date | null;
  shippedAt?: Date | null;
};

const DELIVERED = new Set<string>(['delivered', 'completed']);
const RETURNED = new Set<string>(['returned', 'return_pending_receipt']);

type LineRef = { sourceType: string | null; sourceId: string | null; lineType?: string; codRecordId?: string | null };

type Db = Pick<Prisma.TransactionClient, 'omsOrder' | 'inboundOrder' | '$queryRaw'>;

const qty = (d: Prisma.Decimal | string | number) => {
  const n = Number(d);
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(4)));
};

export function productsText(lines: Array<{ name: string; quantity: Prisma.Decimal | string | number }>): string | null {
  if (lines.length === 0) return null;
  return lines.map((l) => `${l.name} ×${qty(l.quantity)}`).join(', ');
}

/**
 * Details per source id, for the order lines of a settlement (subscription and custom lines have none).
 * D-170: the line that pays the COD of a later delivery has no source; its order's details are under the COD id.
 */
export async function loadLineDetails(db: Db, lines: LineRef[]): Promise<Map<string, LineDetails>> {
  const ids = (type: string) => [
    ...new Set(lines.filter((l) => l.sourceType === type && l.sourceId).map((l) => l.sourceId as string)),
  ];
  const omsIds = ids('oms_order');
  const codIds = lines.filter((l) => l.lineType && isLateCodLine({ lineType: l.lineType, codRecordId: l.codRecordId })).map((l) => l.codRecordId as string);
  const inboundIds = ids('inbound_order');
  const outboundIds = ids('outbound_order');
  const out = new Map<string, LineDetails>();

  if (omsIds.length || codIds.length) {
    const rows = await db.omsOrder.findMany({
      where: codIds.length ? { OR: [{ id: { in: omsIds } }, { codRecord: { id: { in: codIds } } }] } : { id: { in: omsIds } },
      select: {
        id: true,
        ...(codIds.length ? { codRecord: { select: { id: true } } } : {}),
        status: true,
        recipientName: true,
        city: true,
        createdAt: true,
        outForDeliveryAt: true,
        deliveredAt: true,
        returnedAt: true,
        lines: { select: { requestedQuantity: true, product: { select: { name: true } } } },
      },
    });
    for (const r of rows) {
      const details: LineDetails = {
        recipient: r.recipientName ?? null,
        city: r.city?.trim() || null,
        doneAt: DELIVERED.has(r.status) ? r.deliveredAt : RETURNED.has(r.status) ? r.returnedAt : null,
        createdAt: r.createdAt,
        shippedAt: r.outForDeliveryAt,
        products: productsText(r.lines.map((l) => ({ name: l.product.name, quantity: l.requestedQuantity }))),
        orderStatus: r.status,
      };
      out.set(r.id, details);
      const codId = (r as { codRecord?: { id: string } | null }).codRecord?.id;
      if (codId && codIds.includes(codId)) out.set(codId, details);
    }
  }

  if (inboundIds.length) {
    const rows = await db.inboundOrder.findMany({
      where: { id: { in: inboundIds } },
      select: {
        id: true,
        status: true,
        lines: { select: { expectedQuantity: true, receivedQuantity: true, product: { select: { name: true } } } },
      },
    });
    for (const r of rows) {
      out.set(r.id, {
        recipient: null,
        products: productsText(
          r.lines.map((l) => ({
            name: l.product.name,
            quantity: Number(l.receivedQuantity) > 0 ? l.receivedQuantity : l.expectedQuantity,
          })),
        ),
        orderStatus: r.status,
      });
    }
  }

  if (outboundIds.length) {
    // The outbound status enum has a legacy value Prisma does not know: read it as text.
    const heads = await db.$queryRaw<Array<{ id: string; status: string }>>(
      Prisma.sql`SELECT id::text AS id, status::text AS status FROM outbound_orders WHERE id IN (${Prisma.join(
        outboundIds.map((id) => Prisma.sql`${id}::uuid`),
      )})`,
    );
    const lineRows = await db.$queryRaw<Array<{ order_id: string; name: string; quantity: string }>>(
      Prisma.sql`SELECT l.outbound_order_id::text AS order_id, p.name, l.requested_quantity::text AS quantity
                   FROM outbound_order_lines l JOIN products p ON p.id = l.product_id
                  WHERE l.outbound_order_id IN (${Prisma.join(outboundIds.map((id) => Prisma.sql`${id}::uuid`))})
                  ORDER BY l.created_at, l.id`,
    );
    for (const h of heads) {
      out.set(h.id, {
        recipient: null,
        products: productsText(lineRows.filter((l) => l.order_id === h.id).map((l) => ({ name: l.name, quantity: l.quantity }))),
        orderStatus: h.status,
      });
    }
  }

  return out;
}
