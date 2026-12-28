// @vitest-environment jsdom
/** D-168 rows 10, 11: "May collect lira" on a carrier's card. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ShippingApi, type ShippingProviderAdminView } from '../../api/shipping';
import { ToastProvider } from '../ToastProvider';
import { CarrierLiraSwitch } from './CarrierLiraSwitch';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const show = (liraCodAllowed: boolean, canMutate: boolean, isArabic = false) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <CarrierLiraSwitch provider={{ code: 'BABEL_EXPRESS', name: 'Babel Express', liraCodAllowed } as ShippingProviderAdminView} canMutate={canMutate} isArabic={isArabic} />
      </ToastProvider>
    </QueryClientProvider>,
  );

describe('CarrierLiraSwitch', () => {
  it('a super admin turns it off with a reason', async () => {
    const save = vi.spyOn(ShippingApi, 'setProviderLiraCod').mockResolvedValue({ ok: true, code: 'BABEL_EXPRESS', allowed: false, changed: true });
    show(true, true);
    expect(screen.queryByTestId('carrier-lira-off-badge')).toBeNull();
    fireEvent.click(screen.getByTestId('carrier-lira-toggle'));
    expect((screen.getByTestId('carrier-lira-confirm') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId('carrier-lira-reason'), { target: { value: ' Wrong amount ' } });
    fireEvent.click(screen.getByTestId('carrier-lira-confirm'));
    await waitFor(() => expect(save).toHaveBeenCalledWith('BABEL_EXPRESS', { allowed: false, reason: 'Wrong amount' }));
  });

  it('a warehouse manager sees the state and no button', () => {
    show(false, false);
    expect(screen.getByTestId('carrier-lira-off-badge')).toBeTruthy();
    expect(screen.queryByTestId('carrier-lira-toggle')).toBeNull();
  });

  it('is in Arabic without the database code', () => {
    const { container } = show(true, true, true);
    expect(container.textContent).toMatch(/تحصيل الليرة/);
    expect(container.textContent).not.toMatch(/SYP_NEW|[A-Za-z]{4,}/);
  });
});
