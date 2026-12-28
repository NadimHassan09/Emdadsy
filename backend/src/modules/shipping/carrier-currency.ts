/**
 * D-160, rule C2: "SYP" from any carrier is the new Syrian lira; the old one is not used. The owner decided it for all
 * of them (2026-12-27), so no carrier needs its own entry here. EMDAD's internal money stays in USD.
 */
export type SypUnit = 'new' | 'old';

/** The redenomination: 1 new Syrian pound equals 100 old ones. */
export const OLD_SYP_PER_NEW_SYP = 100;

export function carrierSypUnit(_providerCode?: string | null): SypUnit {
  return 'new';
}

/**
 * Unit of a "1 USD = R SYP" rate, read from its size (about 13,000 old or 130 new).
 * Returns null in the ambiguous middle so nothing is rescaled on a doubtful rate.
 */
export function sypUnitOfRate(usdToSypRate: number): SypUnit | null {
  if (!Number.isFinite(usdToSypRate) || usdToSypRate <= 0) return null;
  if (usdToSypRate >= 2000) return 'old';
  if (usdToSypRate <= 500) return 'new';
  return null;
}

/** The platform USD/SYP rate expressed in the carrier's own pound unit. */
export function rateForCarrierUnit(platformRate: number, carrierUnit: SypUnit | null | undefined): number {
  const platformUnit = sypUnitOfRate(platformRate);
  if (!carrierUnit || !platformUnit || carrierUnit === platformUnit) return platformRate;
  return carrierUnit === 'new' ? platformRate / OLD_SYP_PER_NEW_SYP : platformRate * OLD_SYP_PER_NEW_SYP;
}

/** The currency a carrier's price is saved and compared in: its "SYP" is new lira. Empty means dollars, as before. */
export function carrierPriceCurrency(_providerCode: string | null | undefined, currency: string | null | undefined): string {
  const raw = (currency || 'USD').trim().toUpperCase();
  return raw === 'SYP' ? 'SYP_NEW' : raw;
}
