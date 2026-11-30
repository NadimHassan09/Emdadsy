import { Prisma, PrismaClient } from '@prisma/client';

import { convertMoney } from '../../common/money/currency';

/**
 * The mandatory default shipping price list: one Imdad client price per governorate (USD).
 * Built from the owner's own configured price, raised only where enough carrier quotes show
 * that price would be a loss. The generated list is reviewed by the owner before it is applied.
 */

/** The 14 governorates of the address hierarchy, as stored on shipping-fee locations. */
export const SUPPORTED_GOVERNORATES = [
  'إدلب',
  'الحسكة',
  'الرقة',
  'السويداء',
  'القنيطرة',
  'اللاذقية',
  'حلب',
  'حماة',
  'حمص',
  'درعا',
  'دمشق',
  'دير الزور',
  'ريف دمشق',
  'طرطوس',
] as const;

/** Minimum quotes for a governorate before they may change its price. One outlier never does. */
export const MIN_QUOTES_TO_ADJUST = 3;
/** Margin kept above the high carrier quote when a price has to be raised. */
export const MIN_MARGIN_USD = new Prisma.Decimal('0.50');
/** Raised prices are rounded up to this step so the list stays readable. */
export const PRICE_STEP_USD = new Prisma.Decimal('0.25');

/** Spelling-insensitive form: alef variants, taa marbuta, alef maqsura, diacritics and spaces folded. */
function fold(name: string): string {
  return name
    .normalize('NFC')
    .replace(/[ً-ْٰـ]/g, '') // harakat, dagger alef, tatweel
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, '')
    .trim();
}

const CANONICAL = new Map<string, string>();
for (const g of SUPPORTED_GOVERNORATES) {
  CANONICAL.set(fold(g), g);
  // "الحسكة" is often written "حسكة".
  if (g.startsWith('ال')) CANONICAL.set(fold(g.slice(2)), g);
}

/**
 * The governorate as stored on shipping-fee locations, whatever the spelling ("ادلب", "حماه", "ديرالزور").
 * Unknown names come back folded, so they never match a price by accident.
 */
export function normalizeGovernorate(name: string | null | undefined): string {
  const folded = fold(name ?? '');
  return CANONICAL.get(folded) ?? folded;
}

export function isSupportedGovernorate(name: string | null | undefined): boolean {
  return CANONICAL.has(fold(name ?? ''));
}

export type CarrierCostEvidence = { governorate: string; carrierCostUsd: Prisma.Decimal.Value };

function roundUpToStep(value: Prisma.Decimal): Prisma.Decimal {
  return value.div(PRICE_STEP_USD).ceil().times(PRICE_STEP_USD);
}

/** 90th percentile by nearest rank: with few quotes this is the highest one. */
function highQuote(values: Prisma.Decimal[]): Prisma.Decimal {
  const sorted = [...values].sort((a, b) => a.cmp(b));
  const rank = Math.ceil(0.9 * sorted.length);
  return sorted[Math.max(0, rank - 1)];
}

/**
 * Price per governorate (key: normalizeGovernorate). Every supported governorate gets a price.
 * A governorate keeps the owner's base unless at least MIN_QUOTES_TO_ADJUST quotes put the high
 * carrier cost at or above it; then it is raised to that cost plus MIN_MARGIN_USD, rounded up.
 */
export function buildDefaultTemplatePrices(input: {
  ownerBaseUsd: Prisma.Decimal.Value;
  evidence: CarrierCostEvidence[];
}): Record<string, string> {
  const base = new Prisma.Decimal(input.ownerBaseUsd);
  const byGovernorate = new Map<string, Prisma.Decimal[]>();
  for (const row of input.evidence) {
    if (!isSupportedGovernorate(row.governorate)) continue;
    const cost = new Prisma.Decimal(row.carrierCostUsd);
    if (!cost.isFinite() || cost.lte(0)) continue;
    const key = normalizeGovernorate(row.governorate);
    byGovernorate.set(key, [...(byGovernorate.get(key) ?? []), cost]);
  }
  const prices: Record<string, string> = {};
  for (const g of SUPPORTED_GOVERNORATES) {
    const key = normalizeGovernorate(g);
    const quotes = byGovernorate.get(key) ?? [];
    let price = base;
    if (quotes.length >= MIN_QUOTES_TO_ADJUST) {
      const high = highQuote(quotes);
      if (high.gte(base)) price = Prisma.Decimal.max(base, roundUpToStep(high.plus(MIN_MARGIN_USD)));
    }
    prices[key] = price.toFixed(2);
  }
  return prices;
}

/** The default price for a destination. An unknown destination is an error, never a price of 0. */
export function resolveDefaultFee(prices: Record<string, string>, destination: { governorate?: string | null }): string {
  const raw = (destination.governorate ?? '').trim();
  if (!raw) throw new Error('The destination has no governorate, so no default shipping price applies.');
  const price = prices[normalizeGovernorate(raw)];
  if (price == null) {
    throw new Error(`The destination "${raw}" is not a supported governorate, so no default shipping price applies.`);
  }
  return price;
}

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Builds the proposed default list from this database: the owner's configured global price and
 * carrier costs per governorate (stored carrier costs, else the quote), converted to USD with the
 * platform rate. Read-only. Returns the prices and how many quotes each governorate had.
 */
export async function buildDefaultTemplateFromDatabase(db: Db): Promise<{
  ownerBaseUsd: string;
  usdToOldSypRate: number | null;
  prices: Record<string, string>;
  evidenceCounts: Record<string, number>;
  skippedWithoutRate: number;
}> {
  const baseRow = await db.$queryRaw<{ base_rate: Prisma.Decimal }[]>`
    SELECT g.base_rate
      FROM shipping_fee_groups g
     WHERE g.company_id IS NULL
       AND EXISTS (SELECT 1 FROM shipping_fee_group_locations l WHERE l.group_id = g.id AND l.level = 'governorate')
     ORDER BY g.is_default DESC, g.active DESC, g.updated_at DESC
     LIMIT 1`;
  const ownerBaseUsd = baseRow[0]?.base_rate ?? new Prisma.Decimal('3.50');

  // The platform's active rate (same choice as ShippingFxService). Staleness does not matter for a proposal.
  const fx = await db.$queryRaw<{ rate: Prisma.Decimal | null }[]>`
    SELECT CASE WHEN mode = 'automatic' THEN last_auto_rate ELSE manual_rate END AS rate
      FROM shipping_fx_settings
     WHERE id = 'default'`;
  const usdToOldSypRate = fx[0]?.rate != null ? Number(fx[0].rate) : null;

  const rows = await db.$queryRaw<{ governorate: string | null; amount: Prisma.Decimal; currency: string | null }[]>`
    SELECT o.city AS governorate,
           COALESCE(s.shipping_cost, ob.shipping_quoted_price) AS amount,
           CASE WHEN s.shipping_cost IS NOT NULL THEN s.currency ELSE ob.shipping_quoted_currency END AS currency
      FROM oms_orders o
      JOIN outbound_orders ob ON ob.id = o.outbound_order_id
      LEFT JOIN LATERAL (
        SELECT cs.shipping_cost, cs.currency
          FROM carrier_shipments cs
         WHERE cs.outbound_order_id = ob.id AND cs.shipping_cost IS NOT NULL
         ORDER BY cs.created_at DESC
         LIMIT 1
      ) s ON true
     WHERE COALESCE(s.shipping_cost, ob.shipping_quoted_price) IS NOT NULL`;

  const evidence: CarrierCostEvidence[] = [];
  const evidenceCounts: Record<string, number> = {};
  let skippedWithoutRate = 0;
  for (const row of rows) {
    if (!isSupportedGovernorate(row.governorate)) continue;
    const usd = convertMoney(row.amount, row.currency, 'USD', usdToOldSypRate);
    if (usd == null) {
      skippedWithoutRate += 1;
      continue;
    }
    const key = normalizeGovernorate(row.governorate);
    evidence.push({ governorate: key, carrierCostUsd: usd });
    evidenceCounts[key] = (evidenceCounts[key] ?? 0) + 1;
  }

  return {
    ownerBaseUsd: new Prisma.Decimal(ownerBaseUsd).toFixed(2),
    usdToOldSypRate,
    prices: buildDefaultTemplatePrices({ ownerBaseUsd, evidence }),
    evidenceCounts,
    skippedWithoutRate,
  };
}
