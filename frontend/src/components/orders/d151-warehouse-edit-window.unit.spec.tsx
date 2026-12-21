// @vitest-environment jsdom
/** D-151 (owner 2026-12-20): the edit windows of inbound and outbound orders. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InboundApi, type InboundOrder } from '../../api/inbound';
import { OutboundApi, type OutboundOrder } from '../../api/outbound';
import { ToastProvider } from '../ToastProvider';
import { InboundOrderEditWindow, OutboundOrderEditWindow } from './WarehouseOrderEditWindow';

vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: 'super_admin', tenantCompanyId: null } }) }));
vi.mock('../../api/companies', () => ({ CompaniesApi: { list: async () => [{ id: 'co-1', name: 'Trader One' }] } }));
vi.mock('../../api/products', () => ({ ProductsApi: { list: async () => ({ items: [], total: 0 }) } }));
vi.mock('../../api/inventory', () => ({ InventoryApi: { availability: async () => ({ available: '1' }) } }));
vi.mock('../oms/OmsOrderEditWindow', () => ({ OmsOrderEditWindow: (p: { orderId: string }) => <div data-testid="oms-window">{p.orderId}</div> }));

(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const product = { id: 'p1', sku: 'SKU-1', name: 'Widget', uom: 'piece', trackingType: 'none' };
const inbound = {
  id: 'in1', companyId: 'co-1', orderNumber: 'IN-1', status: 'completed', executionMode: 'admin',
  expectedArrivalDate: '2020-01-01T00:00:00.000Z', notes: 'old', executionPlan: null,
  lines: [{ id: 'l1', productId: 'p1', expectedQuantity: '10', receivedQuantity: '8', product }],
} as unknown as InboundOrder;
const outbound = {
  id: 'out1', companyId: 'co-1', orderNumber: 'OUT-1', status: 'shipped', executionMode: 'admin', requiresPacking: true,
  requiredShipDate: '2020-01-01T00:00:00.000Z', destinationAddress: 'Old address', notes: null, executionPlan: null,
  lines: [{ id: 'l1', productId: 'p1', requestedQuantity: '2', product }],
} as unknown as OutboundOrder;
const onClose = vi.fn();

function show(ui: ReactElement) {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider>{ui}</ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const save = () => fireEvent.click(screen.getByTestId('order-edit-save'));
const confirm = async () => fireEvent.click(await screen.findByRole('button', { name: 'Save changes' }));

beforeEach(() => onClose.mockClear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('(D-151) inbound edit window', () => {
  beforeEach(() => {
    vi.spyOn(InboundApi, 'get').mockResolvedValue(inbound);
    vi.spyOn(InboundApi, 'editContext').mockResolvedValue({ orderId: 'in1', editVersion: 'v1', planEditable: false, putawayEditable: false, received: true });
  });

  it('a received order opens with the received quantity, and sends only the change', async () => {
    const edit = vi.spyOn(InboundApi, 'edit').mockResolvedValue(inbound);
    show(<InboundOrderEditWindow orderId="in1" onClose={onClose} />);
    await screen.findByTestId('order-edit-save');
    expect(screen.queryByText('Execution mode')).toBeNull();
    const qty = screen.getByDisplayValue('8');
    fireEvent.change(qty, { target: { value: '6' } });
    save();
    expect(await screen.findByTestId('edit-change')).toHaveTextContent('SKU-1 — Widget8 → 6');
    expect(edit).not.toHaveBeenCalled();
    await confirm();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(edit).toHaveBeenCalledWith('in1', { lines: [{ productId: 'p1', quantity: 6 }], editVersion: 'v1' });
  });

  it('an untouched old order says nothing was changed (its past date is fine)', async () => {
    show(<InboundOrderEditWindow orderId="in1" onClose={onClose} />);
    await screen.findByTestId('order-edit-save');
    save();
    expect(await screen.findByText('Nothing was changed.')).toBeInTheDocument();
  });
});

describe('(D-151) outbound edit window', () => {
  const context = (over: object = {}) =>
    vi.spyOn(OutboundApi, 'editContext').mockResolvedValue({ orderId: 'out1', omsOrderId: null, editVersion: 'v1', planEditable: false, carrier: null, ...over });
  beforeEach(() => {
    vi.spyOn(OutboundApi, 'get').mockResolvedValue(outbound);
  });

  it('a shipped order: sent units count as available, the carrier tip shows, only the change is sent', async () => {
    context({ carrier: { name: 'SILA_SY' } });
    const edit = vi.spyOn(OutboundApi, 'edit').mockResolvedValue(outbound);
    show(<OutboundOrderEditWindow orderId="out1" onClose={onClose} />);
    const qty = await screen.findByDisplayValue('2');
    fireEvent.change(screen.getByDisplayValue('Old address'), { target: { value: 'New address' } });
    await waitFor(() => {
      fireEvent.change(qty, { target: { value: '4' } }); // 2 sent + 1 free = 3
      save();
      expect(screen.getByText('Insufficient stock for one or more products.')).toBeInTheDocument();
    });
    fireEvent.change(qty, { target: { value: '3' } });
    save();
    expect(await screen.findByTestId('edit-carrier-tip')).toHaveTextContent('call Sila');
    await confirm();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(edit).toHaveBeenCalledWith('out1', {
      destinationAddress: 'New address',
      lines: [{ productId: 'p1', quantity: 3 }],
      editVersion: 'v1',
    });
  });

  it('one made from an OMS order opens the OMS window', async () => {
    context({ omsOrderId: 'oms-9' });
    show(<OutboundOrderEditWindow orderId="out1" onClose={onClose} />);
    expect(await screen.findByTestId('oms-window')).toHaveTextContent('oms-9');
  });
});
