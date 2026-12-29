/** @vitest-environment jsdom */
/** New lira, task A3: the page that switches the currency of new orders. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MoneyApi, type OrderCurrencyStatus } from '../../api/money';
import { ToastProvider } from '../../components/ToastProvider';
import { canAccessPath, navItemsForRole } from '../../lib/rbac';
import { OrderCurrencyPage } from './OrderCurrencyPage';

const RATE = { newSypPerUsd: '138.5', source: 'cbs_bulletin', sourceName: null, since: '2026-12-27T10:00:00Z', mode: 'api', setBy: null } as const;
const READY = { rate: RATE, waitingRate: null, dollarOnlyCarriers: [], released: true };
const DOLLARS: OrderCurrencyStatus = { currency: 'USD', switchedAt: null, switchedBy: null, checklist: READY };
const LIRA: OrderCurrencyStatus = { currency: 'SYP_NEW', switchedAt: '2026-12-28T08:00:00Z', switchedBy: 'Yousef', checklist: READY };

async function show(status: OrderCurrencyStatus) {
  vi.mocked(MoneyApi.orderCurrency).mockResolvedValue(status);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <MemoryRouter>
          <OrderCurrencyPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  await screen.findByText(/^New orders are in/);
}
const press = () => screen.getByRole('button', { name: /^Switch new orders to/ });
const word = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });

beforeEach(() => {
  vi.spyOn(MoneyApi, 'orderCurrency').mockResolvedValue(DOLLARS);
  vi.spyOn(MoneyApi, 'switchOrderCurrency').mockResolvedValue(LIRA);
});
afterEach(() => {
  cleanup();
  document.documentElement.dir = '';
  vi.restoreAllMocks();
});

describe('(A3) order currency page', () => {
  it('the button is off until the word is right, then it switches and says since when and by whom', async () => {
    await show(DOLLARS);
    expect(screen.getByText('New orders are in dollars')).toBeInTheDocument();
    expect(screen.getByText(/138\.50 SYP for one dollar/)).toBeInTheDocument();
    expect(press()).toBeDisabled();
    word('liar');
    expect(press()).toBeDisabled();
    word(' Lira ');
    expect(press()).toBeEnabled();
    vi.mocked(MoneyApi.orderCurrency).mockResolvedValue(LIRA);
    fireEvent.click(press());
    await waitFor(() => expect(MoneyApi.switchOrderCurrency).toHaveBeenCalledWith({ to: 'SYP_NEW', typed: 'Lira', acceptWarnings: false }));
    expect(await screen.findByText('New orders are in lira')).toBeInTheDocument();
    expect(screen.getByText(/by Yousef/)).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('in Arabic the word is ليرة', async () => {
    document.documentElement.dir = 'rtl';
    vi.mocked(MoneyApi.orderCurrency).mockResolvedValue(DOLLARS);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <OrderCurrencyPage />
        </ToastProvider>
      </QueryClientProvider>,
    );
    const button = await screen.findByRole('button', { name: 'حوّل الطلبات الجديدة إلى الليرة' });
    word('ليرة');
    expect(button).toBeEnabled();
  });

  it.each([
    ['no rate', { rate: null }, 'There is no exchange rate.'],
    ['a waiting rate', { waitingRate: '175' }, 'A new rate (175) waits for your answer.'],
    ['not released', { released: false }, 'Orders in lira are not released yet.'],
  ])('%s: the reason shows and the right word does not open the button', async (_name, part, text) => {
    await show({ ...DOLLARS, checklist: { ...READY, ...part } });
    expect(screen.getByText(text)).toBeInTheDocument();
    word('lira');
    expect(press()).toBeDisabled();
  });

  it('carriers that may not collect lira must be ticked', async () => {
    await show({ ...DOLLARS, checklist: { ...READY, dollarOnlyCarriers: ['Joud'] } });
    word('lira');
    expect(press()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(press());
    await waitFor(() => expect(MoneyApi.switchOrderCurrency).toHaveBeenCalledWith(expect.objectContaining({ acceptWarnings: true })));
  });

  it('back to dollars asks for its own word and no checklist', async () => {
    await show({ ...LIRA, checklist: { ...READY, rate: null, released: false, dollarOnlyCarriers: ['Joud'] } });
    expect(screen.queryByText('There is no exchange rate.')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    word('dollar');
    fireEvent.click(press());
    await waitFor(() => expect(MoneyApi.switchOrderCurrency).toHaveBeenCalledWith({ to: 'USD', typed: 'dollar', acceptWarnings: false }));
  });

  it('only a super admin has the page and its menu entry; the Backups entry is not marked on it', () => {
    const at = '/settings/order-currency';
    for (const role of ['wh_manager', 'finance', 'viewer', 'wh_operator', 'inventory_controller', 'oms_readonly', 'wms_readonly']) {
      expect(canAccessPath(role, at)).toBe(false);
      expect(navItemsForRole(role).some((i) => i.to === at)).toBe(false);
    }
    expect(canAccessPath('super_admin', at)).toBe(true);
    expect(navItemsForRole('super_admin').filter((i) => i.match(at)).map((i) => i.to)).toEqual([at]);
    expect(canAccessPath('wh_manager', '/settings/backups')).toBe(true);
  });
});
