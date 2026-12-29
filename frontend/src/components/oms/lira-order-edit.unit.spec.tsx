// @vitest-environment jsdom
/** D-163 (task A5): the edit window of a lira order. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OmsApi, type OmsEditContext, type OmsOrderDetail } from '../../api/oms';
import { ToastProvider } from '../ToastProvider';
import { OmsOrderEditWindow } from './OmsOrderEditWindow';

const auth = vi.hoisted(() => ({ role: 'super_admin' }));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: auth.role, tenantCompanyId: null } }) }));
vi.mock('../DeliveryLocationMap', () => ({ DeliveryLocationMap: () => null }));
vi.mock('../../api/companies', () => ({ CompaniesApi: { list: async () => [{ id: 'co-1', name: 'Trader One' }] } }));
vi.mock('../../api/products', () => ({ ProductsApi: { list: async () => ({ items: [], total: 0 }) } }));
vi.mock('../../api/inventory', () => ({ InventoryApi: { availability: async () => ({ available: '10' }) } }));
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const lira = {
  id: 'o1', companyId: 'co-1', orderNumber: 'OMS-1', status: 'processing', requiredShipDate: '2020-01-01T00:00:00.000Z',
  recipientName: 'Sami', recipientPhone: '+963944123456', shippingPhoneCountry: 'SY', city: 'A', district: 'B', addressLine1: 'C',
  paymentMethod: 'COD', currency: 'SYP_NEW', codAmount: '3000', codAmountManual: true, shippingFee: '2.5',
  lines: [{ id: 'l1', productId: 'p1', requestedQuantity: '2', lineNumber: 1, unitPrice: '1500', product: { sku: 'SKU-1', name: 'Widget', uom: 'piece' } }],
};

async function open(over: object = {}, ctx: Partial<OmsEditContext> = {}) {
  vi.spyOn(OmsApi, 'getOrder').mockResolvedValue({ ...lira, ...over } as unknown as OmsOrderDetail);
  vi.spyOn(OmsApi, 'editContext').mockResolvedValue({
    orderId: 'o1', editVersion: 'v1', stockStage: 'reserved', money: { state: 'none', settlementNumber: null, codFeePercent: null }, carrier: null, returned: [], ...ctx,
  });
  vi.spyOn(OmsApi, 'previewLineStock').mockResolvedValue({ picked: false, instructions: [], shortages: [] } as never);
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><OmsOrderEditWindow orderId="o1" onClose={() => undefined} /></ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  await screen.findByTestId('oms-edit-window');
  return vi.spyOn(OmsApi, 'update').mockResolvedValue({ ...lira } as never);
}
const change = (testId: string, value: string) => fireEvent.change(screen.getByTestId(testId), { target: { value } });
const save = () => fireEvent.click(screen.getByTestId('oms-edit-save'));
const confirm = async () => fireEvent.click(await screen.findByRole('button', { name: 'Save changes' }));

beforeEach(() => { auth.role = 'super_admin'; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('(A5) editing a lira order', () => {
  it('super admin: the COD is in SYP, the shipping price in dollars with its estimate, and no database code', async () => {
    const update = await open({ shippingFeeLira: '300', shippingFeeState: 'estimate' });
    expect(screen.getByLabelText(/^COD amount \(SYP\)/)).toHaveValue(3000);
    expect(screen.getByLabelText('Shipping price in dollars (USD)')).toHaveValue(2.5);
    expect(screen.getByTestId('oms-form-fee-lira')).toHaveTextContent('300 SYP');
    expect(document.body.textContent).toMatch(/Unit price \(SYP\)/);
    expect(document.body.textContent).toMatch(/3,000 SYP/);
    expect(document.body.textContent).not.toMatch(/SYP_NEW/);
    change('oms-form-fee', '4');
    expect(screen.getByTestId('oms-form-fee-lira')).not.toHaveTextContent('300 SYP'); // the old estimate is not the new price's
    save();
    expect(await screen.findByTestId('edit-change')).toHaveTextContent('Shipping price in dollars2.5 → 4');
    await confirm();
    await waitFor(() => expect(update).toHaveBeenCalledWith('o1', { shippingFee: 4, editVersion: 'v1' }));
  });

  it.each(['wh_manager', 'finance'])('%s: the shipping fee is a text in lira, never a field or a dollar, and never in the request', async (role) => {
    auth.role = role;
    const update = await open({ shippingFee: undefined, shippingFeeLira: '300', shippingFeeState: 'estimate' });
    expect(screen.queryByTestId('oms-form-fee')).toBeNull();
    expect(screen.getByTestId('oms-form-fee-lira')).toHaveTextContent('300 SYP');
    expect(document.body.textContent).not.toMatch(/USD|\$/);
    fireEvent.change(screen.getByLabelText(/street/i), { target: { value: 'Street 5' } });
    save();
    await confirm();
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(Object.keys(update.mock.calls[0][1])).not.toContain('shippingFee');
    expect(Object.keys(update.mock.calls[0][1])).not.toContain('currency');
  });

  it('without an estimate it says when the fee is calculated, even when a dollar price reached this screen', async () => {
    auth.role = 'wh_manager';
    await open();
    expect(screen.getByTestId('oms-form-fee-lira')).toHaveTextContent('Calculated at the settlement');
    expect(document.body.textContent).not.toMatch(/2\.5/);
  });

  it('a COD or a price with decimals is refused before it is sent', async () => {
    const update = await open();
    change('oms-form-cod', '2500.5');
    save();
    expect(await screen.findByText(/Amounts in lira are whole numbers/)).toBeInTheDocument();
    change('oms-form-cod', '2500');
    save();
    await confirm();
    await waitFor(() => expect(update).toHaveBeenCalledWith('o1', { codAmount: 2500, editVersion: 'v1' }));
  });

  it('already settled: a COD change is announced in lira; a change of the dollar price gets no invented amount', async () => {
    const settled = { money: { state: 'settled', settlementNumber: 'SET-1', codFeePercent: null } } as const;
    await open({}, settled);
    change('oms-form-cod', '2500');
    save();
    expect(await screen.findByTestId('edit-next-settlement')).toHaveTextContent('-500 SYP');
    cleanup();
    await open({}, settled);
    change('oms-form-fee', '4');
    save();
    const text = (await screen.findByTestId('edit-next-settlement')).textContent;
    expect(text).toMatch(/the difference in SYP goes to the client's next settlement\. You see the amount after you save/);
    expect(text).not.toMatch(/\d (SYP|USD)/);
  });

  it('an old dollar order looks and saves as before', async () => {
    auth.role = 'wh_manager';
    const update = await open({ currency: 'USD', codAmount: '29.5', shippingFee: '3', lines: [{ ...lira.lines[0], unitPrice: '14.75' }] });
    expect(screen.getByLabelText(/^COD amount \(USD\)/)).toHaveValue(29.5);
    change('oms-form-fee', '3.25');
    expect(screen.queryByTestId('oms-form-fee-lira')).toBeNull();
    save();
    await confirm();
    await waitFor(() => expect(update).toHaveBeenCalledWith('o1', { shippingFee: 3.25, editVersion: 'v1' }));
  });
});
