// @vitest-environment jsdom
/** D-151 (owner 2026-12-20): the one edit window of an OMS order. */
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
vi.mock('../../api/inventory', () => ({ InventoryApi: { availability: async () => ({ available: '1' }) } }));

(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const order = {
  id: 'o1',
  companyId: 'co-1',
  orderNumber: 'OMS-1',
  status: 'delivered',
  requiredShipDate: '2020-01-01T00:00:00.000Z',
  recipientName: 'Sami',
  recipientPhone: '+963944123456',
  shippingPhoneCountry: 'SY',
  city: 'Old name',
  district: 'Old area',
  addressLine1: 'Old town',
  paymentMethod: 'COD',
  codAmount: '29',
  codAmountManual: true,
  shippingFee: '3',
  lines: [
    { id: 'l1', productId: 'p1', requestedQuantity: '2', lineNumber: 1, unitPrice: '14.5', product: { sku: 'SKU-1', name: 'Widget', uom: 'piece' } },
  ],
} as unknown as OmsOrderDetail;
const onClose = vi.fn();

async function open(ctx: Partial<OmsEditContext> = {}) {
  vi.spyOn(OmsApi, 'getOrder').mockResolvedValue(order);
  vi.spyOn(OmsApi, 'editContext').mockResolvedValue({
    orderId: 'o1',
    editVersion: 'v1',
    stockStage: 'sent',
    money: { state: 'none', settlementNumber: null, codFeePercent: null },
    carrier: null,
    returned: [],
    ...ctx,
  });
  vi.spyOn(OmsApi, 'previewLineStock').mockResolvedValue({ picked: false, instructions: [], shortages: [] } as never);
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider>
          <OmsOrderEditWindow orderId="o1" onClose={onClose} />
        </ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  await screen.findByTestId('oms-edit-window');
}
const cod = () => screen.getByLabelText(/COD amount/i);
const save = () => fireEvent.click(screen.getByTestId('oms-edit-save'));

beforeEach(() => {
  auth.role = 'super_admin';
  onClose.mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('(D-151) OMS order edit window', () => {
  it('a delivered order opens with every field editable and the client locked', async () => {
    await open();
    await waitFor(() => expect(screen.getByLabelText('Client')).toHaveValue('Trader One'));
    expect(screen.getByLabelText('Client')).toBeDisabled();
    for (const field of [/recipient name/i, /street/i, /required ship date/i, /payment method/i, /COD amount/i, /shipping fee/i, /^notes$/i, 'Quantity', 'Unit price']) {
      expect(screen.getByLabelText(field), String(field)).toBeEnabled();
    }
    expect(screen.queryByRole('link')).toBeNull(); // nothing sends the user to another page
  });

  it('asks once, then sends only the change with the version the window was opened with', async () => {
    await open({ money: { state: 'settled', settlementNumber: 'SET-1', codFeePercent: null } });
    const update = vi.spyOn(OmsApi, 'update').mockResolvedValue({ ...order, editMoney: { nextSettlementAmount: '-9.00' } } as never);
    fireEvent.change(cod(), { target: { value: '20' } });
    save();
    expect(await screen.findByTestId('edit-change')).toHaveTextContent('COD amount29 → 20');
    expect(screen.getByTestId('edit-next-settlement')).toHaveTextContent('-9.00 USD');
    expect(update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/note for the order history/i), { target: { value: 'broken item' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith('o1', { codAmount: 20, editVersion: 'v1', editNote: 'broken item' });
  });

  it('nothing changed: says so and does not ask', async () => {
    await open();
    save();
    expect(await screen.findByText('Nothing was changed.')).toBeInTheDocument();
    expect(screen.queryByTestId('edit-save-alert')).toBeNull();
  });

  it('sent units count as available, so only missing extra units stop a save', async () => {
    await open(); // 2 sent, 1 free: up to 3 is possible
    const qty = screen.getByLabelText('Quantity');
    await screen.findByText('3');
    fireEvent.change(qty, { target: { value: '4' } });
    save();
    expect(await screen.findByText('Not enough stock for one or more products.')).toBeInTheDocument();
    fireEvent.change(qty, { target: { value: '3' } });
    save();
    expect(await screen.findByTestId('edit-save-alert')).toBeInTheDocument();
  });

  it("a colleague's edit in between is not overwritten: the window offers to reload", async () => {
    await open();
    vi.spyOn(OmsApi, 'update').mockRejectedValue(new Error('Someone else edited this order while you had it open.'));
    fireEvent.change(cod(), { target: { value: '20' } });
    save();
    fireEvent.click(await screen.findByRole('button', { name: 'Save changes' }));
    fireEvent.click(await screen.findByTestId('oms-edit-reload'));
    await waitFor(() => expect(OmsApi.getOrder).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(cod()).toHaveValue(29));
  });

  it('a role that sees no money gets no money field', async () => {
    auth.role = 'inventory_controller';
    await open();
    expect(screen.queryByLabelText(/COD amount/i)).toBeNull();
    expect(screen.queryByLabelText(/shipping fee/i)).toBeNull();
    expect(screen.queryByLabelText('Unit price')).toBeNull();
  });
});
