/**
 * Owner (2026-12-07): the Sheets page is hidden from the client menu until the Google Sheets
 * workflow is decided. Neither client role sees it; the other menu items are unchanged.
 */
import { describe, expect, it } from 'vitest';
import { clientNavForRole, SHEETS_PAGE_HIDDEN } from './rbac';

describe('Sheets page hidden from the client menu', () => {
  it('is switched off', () => {
    expect(SHEETS_PAGE_HIDDEN).toBe(true);
  });

  it.each(['client_admin', 'client_staff'] as const)('%s has no Sheets item', (role) => {
    const paths = clientNavForRole(role).map((i) => i.to);
    expect(paths).not.toContain('/sheets');
    expect(paths).toContain('/dashboard');
    expect(paths).toContain('/ecommerce-orders');
  });
});
