import { Prisma } from '@prisma/client';

import { toDecimal } from './money';
import type { OrderCurrency } from './order-currency';

type SettingsReader = Pick<Prisma.TransactionClient, 'moneySettings' | 'shippingFxSettings'>;

/** D-160: the currency new orders get now. Read it inside the transaction that creates the row. */
export async function currentOrderCurrency(db: SettingsReader): Promise<OrderCurrency> {
  const row = await db.moneySettings.findUnique({ where: { id: 'default' }, select: { orderCurrency: true } });
  return row?.orderCurrency === 'SYP_NEW' ? 'SYP_NEW' : 'USD';
}

/**
 * The rate in use: NEW lira for one dollar (138.5), or null when there is none that can be used.
 * `shipping_fx_settings.manual_rate` stays the one stored rate and counts the OLD pound (100 old = 1 new).
 */
export async function activeNewSypPerUsd(db: SettingsReader): Promise<Prisma.Decimal | null> {
  const row = await db.shippingFxSettings.findUnique({ where: { id: 'default' }, select: { manualRate: true } });
  if (row?.manualRate == null) return null;
  const rate = toDecimal(row.manualRate).div(100);
  return rate.gte(20) && rate.lte(2000) ? rate : null;
}

/** On lira orders only a super admin sees dollar prices, dollar cost and profit. */
export function canSeeDollars(user: { role?: string | null } | null | undefined): boolean {
  return user?.role === 'super_admin';
}
