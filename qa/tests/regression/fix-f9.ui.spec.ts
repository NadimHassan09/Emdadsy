import { test, expect } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { uiGuard, uiLoggedIn, gotoStable, src } from './_rg';

// covers: F9 fixes (admin app resilience, wording, titles)
test.describe('RG F9 — admin UI', () => {
  test('[RG-F9-001] page <title> is "<page> – EMDAD" on a list route @blocking @P1', async ({ page }) => {
    uiGuard('admin');
    note('S: sprint F9', 'document.title ends with "– EMDAD" and is not the bare default');
    if (!uiLoggedIn('admin')) blocked('no admin login state');
    await gotoStable(page, '/orders/inbound');
    await expect.poll(() => page.title()).toMatch(/– EMDAD$/);
  });

  test('[RG-F9-002] toast container is a polite live region (source check) @blocking @P1', async () => {
    note('S: sprint F9', 'ToastProvider declares role=status + aria-live=polite');
    const s = src('frontend/src/components/ToastProvider.tsx');
    expect(s).toContain('role="status"');
    expect(s).toContain('aria-live="polite"');
  });

  test('[RG-F9-003] filter Reset button is not danger-styled (source check) @blocking @P1', async () => {
    note('S: sprint F9', 'FilterActions does not use the danger variant/class');
    const s = src('frontend/src/components/FilterActions.tsx');
    expect(s).not.toContain('variant="danger"');
    expect(s).not.toContain('FILTER_RESET_BUTTON_CLASS');
  });

  test('[RG-F9-004] no "Field Delivery" wording in admin source @blocking @P1', async () => {
    note('S: sprint F9', 'failed_delivery label is "Failed Delivery"');
    expect(src('frontend/src/lib/oms-commercial-status.ts')).not.toContain('Field Delivery');
  });

  test('[RG-F9-005] error boundary wraps routed pages (source check) @blocking @P1', async () => {
    note('S: sprint F9', 'Layout wraps Outlet in ErrorBoundary; main.tsx wraps router');
    expect(src('frontend/src/components/Layout.tsx')).toContain('<ErrorBoundary');
    expect(src('frontend/src/main.tsx')).toContain('<ErrorBoundary>');
  });
});
