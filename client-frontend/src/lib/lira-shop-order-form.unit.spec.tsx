// @vitest-environment jsdom
/** D-162, D-163 (tasks A4, A5): the shop's order form and sheet name the currency, and never carry a price into another one. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OmsSheet } from '../components/sheets/OmsSheet';
import { CreateEcommerceOrderPage } from '../pages/CreateEcommerceOrderPage';
import { apiClient } from '../services/apiClient';
import * as orders from '../services/clientOmsOrdersService';

const ui = vi.hoisted(() => ({ arabic: false }));
vi.mock('./client-ui-language', async (orig) => ({ ...(await orig<object>()), isClientArabic: () => ui.arabic }));
vi.mock('../hooks/useClientOperationalAccess', () => ({ useClientOperationalAccess: () => ({ operationalAllowed: true, actionBlockedReason: null }) }));
vi.mock('../components/DeliveryLocationMap', () => ({ DeliveryLocationMap: () => null }));
vi.mock('../services/clientInventoryService', () => ({ fetchProductAvailability: async () => ({ available: '100' }) }));
vi.mock('../services/clientProductsService', () => ({
  fetchClientProducts: async () => ({ items: [{ id: 'p1', sku: 'SKU-1', name: 'Widget', uom: 'piece', status: 'active', totalOnHand: '9' }], total: 1 }),
}));
vi.mock('../components/CascadingAddressSelector', () => ({
  CascadingAddressSelector: (p: { onChange: (v: object) => void }) => (
    <button type="button" onClick={() => p.onChange({ city: 'دمشق', district: 'دمشق', addressLine1: 'أبو رمانة' })}>pick area</button>
  ),
}));
vi.mock('../components/sheets/SearchableSelect', () => ({
  SearchableSelect: (p: { value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) => (
    <select value={p.value} onChange={(e) => p.onChange(e.target.value)}><option value="" />{p.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
  ),
}));
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

let live: string;
const CHANGED = Object.assign(new Error('Orders are now in Syrian lira (SYP). Check the amounts and send again. / الطلبات الآن بالليرة السورية. راجع المبالغ وأرسل من جديد.'), { code: 'ORDER_CURRENCY_CHANGED' });
const NOTICE = /prices you typed before were removed/i;
const inApp = (ui: JSX.Element, at = '/new') =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Routes><Route path="/new" element={ui} /><Route path="/ecommerce-orders/:id/edit" element={ui} /><Route path="*" element={<p>done</p>} /></Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
const price = () => screen.getByLabelText(/^Price/) as HTMLInputElement;
const send = () => fireEvent.submit(document.getElementById('create-client-oms')!);

async function fillForm(unitPrice: string) {
  await waitFor(() => expect(price()).toBeEnabled());
  fireEvent.change(screen.getByLabelText(/Recipient name/), { target: { value: 'Sami' } });
  fireEvent.change(screen.getByLabelText(/Recipient phone/, { selector: 'input' }), { target: { value: '944123456' } });
  fireEvent.click(screen.getByText('pick area'));
  fireEvent.change(screen.getByLabelText(/Payment method/), { target: { value: 'COD' } });
  fireEvent.click(screen.getByPlaceholderText('Pick product…'));
  await screen.findByText(/SKU-1/);
  fireEvent.keyDown(screen.getByPlaceholderText('Pick product…'), { key: 'ArrowDown' });
  fireEvent.keyDown(screen.getByPlaceholderText('Pick product…'), { key: 'Enter' });
  fireEvent.change(screen.getByLabelText(/^Qty/), { target: { value: '2' } });
  fireEvent.change(price(), { target: { value: unitPrice } });
}

beforeEach(() => {
  live = 'USD';
  ui.arabic = false;
  vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url !== '/money/order-currency') throw new Error(`unexpected ${url}`);
    return { data: { currency: live } };
  });
  vi.spyOn(orders, 'createClientOmsOrder').mockResolvedValue({ id: 'o1', orderNumber: 'OMS-1' } as never);
  vi.spyOn(orders, 'updateClientOmsOrder').mockResolvedValue({ id: 'o1' } as never);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('(A4) the shop makes an order', () => {
  it.each([['USD', '45', 45], ['SYP', '1500', 1500]])('%s: the price says it and the request sends it', async (currency, typed, sent) => {
    live = currency;
    inApp(<CreateEcommerceOrderPage />);
    await fillForm(typed);
    expect(screen.getByLabelText(new RegExp(`^Price \\(${currency}\\)`))).toBeInTheDocument();
    send();
    await waitFor(() => expect(orders.createClientOmsOrder).toHaveBeenCalled());
    expect(vi.mocked(orders.createClientOmsOrder).mock.calls[0][0]).toMatchObject({ currency, lines: [{ productId: 'p1', requestedQuantity: 2, unitPrice: sent }] });
  });

  it('in Arabic the lira is written SYP too, never a code of ours', async () => {
    live = 'SYP';
    ui.arabic = true;
    inApp(<CreateEcommerceOrderPage />);
    expect(await screen.findByLabelText(/^السعر \(SYP\)/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/SYP_NEW/);
  });

  it('a tab opened before the switch: refused, the price is emptied, the rest stays, and it says why', async () => {
    vi.mocked(orders.createClientOmsOrder).mockImplementation(async () => { live = 'SYP'; throw CHANGED; });
    inApp(<CreateEcommerceOrderPage />);
    await fillForm('45');
    send();
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(screen.queryByText(/Check the amounts/)).toBeNull(); // said once
    expect(price()).toHaveValue('');
    expect(screen.getByLabelText(/^Price \(SYP\)/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Recipient name/)).toHaveValue('Sami');
    expect(screen.getByLabelText(/^Qty/)).toHaveValue('2');
  });

  it('a lira price with decimals is refused before it is sent', async () => {
    live = 'SYP';
    inApp(<CreateEcommerceOrderPage />);
    await fillForm('1500.5');
    send();
    expect(await screen.findByText(/Prices in lira are whole numbers/)).toBeInTheDocument();
    expect(orders.createClientOmsOrder).not.toHaveBeenCalled();
  });

  it('while the currency is not known nothing can be priced or sent', async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new Error('offline'));
    inApp(<CreateEcommerceOrderPage />);
    await act(async () => {});
    expect(price()).toBeDisabled();
    send();
    expect(await screen.findByText(/Could not read the currency of new orders/)).toBeInTheDocument();
    expect(orders.createClientOmsOrder).not.toHaveBeenCalled();
  });
});

describe('(A5) the shop edits an order', () => {
  it.each([['USD', 'SYP', '45'], ['SYP_NEW', 'SYP', '1500'], ['SYP_NEW', 'USD', '1500']])('an order in %s while the switch is on %s keeps its own currency and price', async (own, now, unitPrice) => {
    live = now;
    vi.spyOn(orders, 'fetchClientOmsOrder').mockResolvedValue({
      id: 'o1', status: 'waiting_for_confirmation', requiredShipDate: '2030-01-01', recipientName: 'Sami', recipientPhone: '+963944123456',
      city: 'دمشق', district: 'دمشق', addressLine1: 'أبو رمانة', paymentMethod: 'COD', currency: own,
      lines: [{ product: { id: 'p1', sku: 'SKU-1', name: 'Widget' }, requestedQuantity: '2', unitPrice }],
    } as never);
    inApp(<CreateEcommerceOrderPage />, '/ecommerce-orders/o1/edit');
    const shown = own === 'USD' ? 'USD' : 'SYP';
    await waitFor(() => expect(price()).toHaveValue(unitPrice));
    expect(screen.getByLabelText(new RegExp(`^Price \\(${shown}\\)`))).toBeEnabled();
    expect(screen.queryByText(NOTICE)).toBeNull();
    send();
    await waitFor(() => expect(orders.updateClientOmsOrder).toHaveBeenCalled());
    expect(Object.keys(vi.mocked(orders.updateClientOmsOrder).mock.calls[0][1])).not.toContain('currency');
  });
});

describe('(A4) the shop sheet', () => {
  const row = async () => {
    inApp(<OmsSheet isArabic={false} />);
    fireEvent.click(await screen.findByText('+ Add row'));
    const cells = () => [...document.querySelectorAll('tbody td')];
    const field = (i: number) => cells()[i].querySelector('input, select')!;
    fireEvent.change(field(2), { target: { value: 'Sami' } });
    fireEvent.change(field(9), { target: { value: 'p1' } });
    return { price: () => field(11) as HTMLInputElement, name: () => field(2) as HTMLInputElement };
  };
  beforeEach(() => { vi.spyOn(orders, 'fetchClientOmsOrders').mockResolvedValue({ items: [], total: 0 } as never); });

  it('on lira: the heading and the help say SYP, and the row is sent as SYP', async () => {
    live = 'SYP';
    const r = await row();
    expect(screen.getByText('Unit price (SYP)')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/USD|SYP_NEW/);
    fireEvent.change(r.price(), { target: { value: '1500' } });
    fireEvent.click(screen.getByText(/Save changes/));
    await waitFor(() => expect(orders.createClientOmsOrder).toHaveBeenCalled());
    expect(vi.mocked(orders.createClientOmsOrder).mock.calls[0][0]).toMatchObject({ currency: 'SYP', lines: [{ unitPrice: 1500 }] });
  });

  it('typed before the switch: the row says why, its price is emptied, the rest stays', async () => {
    vi.mocked(orders.createClientOmsOrder).mockImplementation(async () => { live = 'SYP'; throw CHANGED; });
    const r = await row();
    fireEvent.change(r.price(), { target: { value: '45' } });
    fireEvent.click(screen.getByText(/Save changes/));
    expect(await screen.findByText('Unit price (SYP)')).toBeInTheDocument();
    expect(await screen.findByText('Orders are now in Syrian lira (SYP). Check the amounts and send again.')).toBeInTheDocument();
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(r.price()).toHaveValue(null);
    expect(r.name()).toHaveValue('Sami');
  });
});
