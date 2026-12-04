import { CanActivate, ForbiddenException, Injectable, NotFoundException, UseGuards } from '@nestjs/common';

/**
 * FIN-0212 (R1, D-070): settlements are built behind one server-side switch, off by default.
 *
 *  - `FINANCE_SETTLEMENTS_ENABLED=true` (or `1`) turns the settlement routes on.
 *  - Off: every settlement route answers 404, as if it did not exist; the old invoice, ledger and
 *    payout flows are unchanged.
 *  - On (go-live, Milestone 13): the retired flows refuse new writes in the same deploy through
 *    `assertLegacyFinanceWritable()` (wired by Milestone 13, FIN-0171..FIN-0174).
 *
 * Read on every call, so a test (or an operator restart) sees the current value.
 */
export function settlementsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.FINANCE_SETTLEMENTS_ENABLED ?? '').trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'yes' || v === 'on';
}

export const SETTLEMENTS_OFF_MESSAGE = 'Settlements are not available yet.';

export function assertSettlementsEnabled(): void {
  if (!settlementsEnabled()) throw new NotFoundException(SETTLEMENTS_OFF_MESSAGE);
}

export const LEGACY_FINANCE_RETIRED_MESSAGE =
  'Invoices, balances and payout requests are replaced by settlements. / تم استبدال الفواتير والأرصدة وطلبات الدفع بالتسويات.';

/** For Milestone 13: a retired invoice, ledger or payout write is refused once settlements are live. */
export function assertLegacyFinanceWritable(): void {
  if (settlementsEnabled()) throw new ForbiddenException(LEGACY_FINANCE_RETIRED_MESSAGE);
}

@Injectable()
export class SettlementsEnabledGuard implements CanActivate {
  canActivate(): boolean {
    assertSettlementsEnabled();
    return true;
  }
}

/** FIN-0173: the old invoice and ledger rows are written only while the switch is off. */
export function legacyLedgerLive(): boolean {
  return !settlementsEnabled();
}

@Injectable()
export class LegacyFinanceWriteGuard implements CanActivate {
  canActivate(): boolean {
    assertLegacyFinanceWritable();
    return true;
  }
}

/** FIN-0171..FIN-0174 (D-120): a retired write route; refused once settlements are live. */
export const RetiredByGoLive = () => UseGuards(LegacyFinanceWriteGuard);

/** Class or route decorator: the route exists only while the switch is on. */
export const RequiresSettlements = () => UseGuards(SettlementsEnabledGuard);
