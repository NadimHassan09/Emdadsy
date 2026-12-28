// @vitest-environment jsdom
/** D-162 (task A4): the admin's new-order form never saves a price in a currency the person did not see. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearListUiCache, readListUiCache, writeListUiCache } from '../../../shared/design-system-next/hooks/listUiCache';
import { MoneyApi, type OrderCurrency } from '../api/money';
import { OmsApi } from '../api/oms';
import { ToastProvider } from '../components/ToastProvider';
import { OmsOrderCreatePage } from './OmsOrderCreatePage';

vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: 'super_admin', tenantCompanyId: null } }) }));
vi.mock('../components/DeliveryLocationMap', () => ({ DeliveryLocationMap: () => null }));
vi.mock('../api/companies', () => ({ CompaniesApi: { list: async () => [{ id: 'co-1', name: 'Trader One' }] } }));
vi.mock('../api/products', () => ({
  ProductsApi: { list: async () => ({ items: [{ id: 'p1', sku: 'SKU-1', name: 'Widget', uom: 'piece', status: 'active' }], total: 1 }) },
}));
vi.mock('../api/inventory', () => ({ InventoryApi: { availability: async () => ({ available: '100' }) } }));
vi.mock('../data/syria-address', async (orig) => ({ ...(await orig<object>()), validateSyrianAddressHierarchy: () => ({ valid: true }) }));
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const KEY = 'form:/orders/oms/new';
const draft = (over: object = {}) => ({
  companyId: 'co-1', recipientName: 'Sami', recipientPhone: '+963944123456', recipientPhoneCountry: 'SY',
  city: 'دمشق', district: 'دمشق', addressLine1: 'أبو رمانة', paymentMethod: 'COD',
  lines: [{ key: 'k1', productId: 'p1', requestedQuantity: '2', unitPrice: '45' }],
  ...over,
});
let live: OrderCurrency;
const open = () => {
  vi.spyOn(MoneyApi, 'orderCurrency').mockImplementation(async () => ({ currency: live }));
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><OmsOrderCreatePage /></ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
};
const price = () => screen.getByLabelText(/^Unit price/) as HTMLInputElement;
const type = (value: string) => fireEvent.change(price(), { target: { value } });
// The browser itself already stops an empty or fractional price; this goes past it, to the form's own check.
const send = () => fireEvent.submit(document.getElementById('create-admin-oms')!);
const NOTICE = /prices you typed before were removed/i;

beforeEach(() => { live = 'USD'; });
afterEach(() => { cleanup(); clearListUiCache(KEY); vi.restoreAllMocks(); });

describe('(A4) new order form and the currency of the switch', () => {
  it('on dollars: as today, with the currency at the price and in the request', async () => {
    writeListUiCache(KEY, draft({ currency: 'USD' }));
    const create = vi.spyOn(OmsApi, 'create').mockResolvedValue({ id: 'o1' } as never);
    open();
    await waitFor(() => expect(price()).toBeEnabled());
    expect(screen.getAllByText(/Unit price \(USD\)/).length).toBeGreaterThan(0);
    expect(price()).toHaveValue(45);
    expect(screen.queryByText(NOTICE)).toBeNull();
    type('12.5');
    send();
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0]).toMatchObject({ currency: 'USD', lines: [{ unitPrice: 12.5 }] });
  });

  it('on lira: SYP at the price and the subtotal, sent as SYP, and never the database code', async () => {
    live = 'SYP_NEW';
    writeListUiCache(KEY, draft({ currency: 'SYP', lines: [{ key: 'k1', productId: 'p1', requestedQuantity: '2', unitPrice: '1500' }] }));
    const create = vi.spyOn(OmsApi, 'create').mockResolvedValue({ id: 'o1' } as never);
    open();
    await waitFor(() => expect(price()).toBeEnabled());
    expect(document.body.textContent).toMatch(/Unit price \(SYP\)/);
    expect(document.body.textContent).toMatch(/3,000 SYP/);
    expect(document.body.textContent).not.toMatch(/SYP_NEW|USD/);
    send();
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0]).toMatchObject({ currency: 'SYP', lines: [{ unitPrice: 1500 }] });
  });

  it.each([['USD'], [undefined]])('a kept half-typed order from %s comes back without its price, with a notice, and the rest stays', async (currency) => {
    live = 'SYP_NEW';
    writeListUiCache(KEY, draft({ currency }));
    open();
    expect(await screen.findByText(NOTICE)).toHaveTextContent('Syrian lira (SYP)');
    expect(price()).toHaveValue(null);
    expect(screen.getByLabelText(/Recipient name/)).toHaveValue('Sami');
    expect(screen.getByLabelText('Quantity')).toHaveValue(2);
    await waitFor(() => expect(readListUiCache<{ currency: string }>(KEY)?.currency).toBe('SYP'));
  });

  it('a form opened before the switch and sent after it: the server refuses, the prices are emptied, the rest stays', async () => {
    writeListUiCache(KEY, draft({ currency: 'USD' }));
    const create = vi.spyOn(OmsApi, 'create').mockImplementation(async () => {
      live = 'SYP_NEW';
      throw Object.assign(new Error('Orders are now in Syrian lira (SYP). Check the amounts and send again. / الطلبات الآن بالليرة السورية. راجع المبالغ وأرسل من جديد.'), { code: 'ORDER_CURRENCY_CHANGED' });
    });
    open();
    await waitFor(() => expect(price()).toBeEnabled());
    send();
    expect(await screen.findByText(NOTICE)).toHaveTextContent('Syrian lira (SYP)');
    expect(screen.queryByRole('alert')).toBeNull(); // said once
    await waitFor(() => expect(document.body.textContent).toMatch(/Unit price \(SYP\)/));
    expect(price()).toHaveValue(null);
    expect(screen.getByLabelText(/Recipient name/)).toHaveValue('Sami');
    send();
    expect(await screen.findByText('Each product line needs a valid price.')).toBeInTheDocument();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('lira prices are whole, and so is quantity x price', async () => {
    live = 'SYP_NEW';
    writeListUiCache(KEY, draft({ currency: 'SYP' }));
    const create = vi.spyOn(OmsApi, 'create');
    open();
    await waitFor(() => expect(price()).toBeEnabled());
    type('1500.5');
    send();
    expect(await screen.findByText(/Prices in lira are whole numbers/)).toBeInTheDocument();
    type('1500');
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '0.333' } });
    send();
    expect(await screen.findByText(/Quantity × price must be a whole number of lira/)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('while the currency is not known no price can be typed and nothing is sent', async () => {
    writeListUiCache(KEY, draft({ currency: 'USD' }));
    const create = vi.spyOn(OmsApi, 'create');
    open();
    vi.mocked(MoneyApi.orderCurrency).mockRejectedValue(new Error('offline'));
    cleanup();
    open();
    vi.mocked(MoneyApi.orderCurrency).mockRejectedValue(new Error('offline'));
    await act(async () => {});
    expect(price()).toBeDisabled();
    send();
    expect(await screen.findByText(/Could not read the currency of new orders/)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });
});
