import { Prisma, StockStatus } from '@prisma/client';

/**
 * Sets the stock status of the plain (no package) stock row of a product at a location. Shared by the
 * warehouse-returns posting and, since M1-05 (D-134), the damaged remainder of "Confirm return receipt".
 */
export async function setReturnStockStatusInTx(
  tx: Prisma.TransactionClient,
  m: {
    companyId: string;
    productId: string;
    locationId: string;
    lotId: string | null;
    status: StockStatus;
  },
): Promise<void> {
  const lotId = m.lotId;
  if (lotId) {
    await tx.$executeRaw`
      UPDATE current_stock
         SET status = ${m.status}::stock_status,
             last_movement_at = NOW()
       WHERE company_id = ${m.companyId}::uuid
         AND product_id = ${m.productId}::uuid
         AND location_id = ${m.locationId}::uuid
         AND lot_id = ${lotId}::uuid
         AND package_id IS NULL
    `;
  } else {
    await tx.$executeRaw`
      UPDATE current_stock
         SET status = ${m.status}::stock_status,
             last_movement_at = NOW()
       WHERE company_id = ${m.companyId}::uuid
         AND product_id = ${m.productId}::uuid
         AND location_id = ${m.locationId}::uuid
         AND lot_id IS NULL
         AND package_id IS NULL
    `;
  }
}
