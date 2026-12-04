import type { OmsCodStatus } from '../api/oms';

/**
 * M1-02 / D-112: why "Revert delivery" is refused because of the order's COD, or null when it may go ahead.
 * The order carries the legacy COD field derived from the COD record (`collected` = Available,
 * `remitted` = paid out, `settled`). The server refuses the same cases; this only explains them first.
 */
export function deliveryRevertBlock(codStatus: OmsCodStatus | null | undefined): string | null {
  switch (codStatus) {
    case 'collected':
      return 'The COD of this order is Available (cash received). Move the COD back to Pending first, then revert the delivery.';
    case 'remitted':
      return 'This COD was paid out before settlements and cannot change.';
    case 'settled':
      return 'This COD is settled and cannot change.';
    default:
      return null;
  }
}
