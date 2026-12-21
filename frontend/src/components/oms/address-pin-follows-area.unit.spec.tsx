// @vitest-environment jsdom
/**
 * Owner 2026-12-12: after a different governorate / city / town is picked in the edit form, the old map pin
 * (the old address coordinates) is removed, so the old point is neither shown nor kept.
 */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi, type OmsEditContext, type OmsOrderDetail } from '../../api/oms';
import { ToastProvider } from '../ToastProvider';
import { OmsOrderEditWindow } from './OmsOrderEditWindow';

vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: 'super_admin', tenantCompanyId: null } }) }));
// The map stand-in shows the pin the form holds.
vi.mock('../DeliveryLocationMap', () => ({
  DeliveryLocationMap: (p: { lat: string; lng: string }) => <div data-testid="pin">{p.lat ? `${p.lat},${p.lng}` : 'no pin'}</div>,
}));
// The dropdown stand-in: one button picks another area, one re-picks the same area.
vi.mock('../CascadingAddressSelector', () => ({
  CascadingAddressSelector: (p: { value: { city: string; district: string; addressLine1: string }; onChange: (v: unknown) => void }) => (
    <div>
      <button type="button" onClick={() => p.onChange({ city: 'Hasakah', district: 'Hasakah', addressLine1: '16 Tishreen' })}>pick other area</button>
      <button type="button" onClick={() => p.onChange({ ...p.value })}>pick same area</button>
    </div>
  ),
}));
vi.mock('../../api/companies', () => ({ CompaniesApi: { list: async () => [] } }));
vi.mock('../../api/products', () => ({ ProductsApi: { list: async () => ({ items: [], total: 0 }) } }));
vi.mock('../../data/syria-address', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  validateSyrianAddressHierarchy: () => ({ valid: true }),
}));
vi.mock('../../api/inventory', () => ({ InventoryApi: { availability: async () => ({ available: '10' }) } }));
vi.mock('../../api/shipping', () => ({ ShippingApi: { listProviders: async () => [] } }));

(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function order(over: Partial<OmsOrderDetail> = {}): OmsOrderDetail {
  return {
    id: 'o1',
    companyId: 'co-1',
    orderNumber: 'OMS-1',
    status: 'processing',
    requiredShipDate: '2030-01-01T00:00:00.000Z',
    destinationAddress: 'x',
    requiresPacking: true,
    recipientName: 'Sami',
    recipientPhone: '+963944123456',
    shippingPhoneCountry: 'SY',
    shippingReceiverLat: '33.5',
    shippingReceiverLng: '36.3',
    city: 'Damascus',
    district: 'Damascus',
    addressLine1: 'Rawda',
    paymentMethod: 'COD',
    shippingFee: '0',
    currency: 'USD',
    codAmount: '7',
    codAmountManual: false,
    editRules: {
      details: { editable: true, reason: null },
      lines: { editable: false, reason: 'locked' },
      carrierChange: { allowed: true, requiresCancel: false, reason: null },
      hasActiveShipment: false,
    },
    lines: [
      {
        id: 'l1',
        productId: 'p1',
        requestedQuantity: '2',
        specificLotId: null,
        lineNumber: 1,
        unitPrice: '3.5',
        lineTotal: '7',
        product: { id: 'p1', sku: 'SKU-1', name: 'Widget', status: 'active', trackingType: 'none', uom: 'piece' },
      },
    ],
    ...over,
  } as unknown as OmsOrderDetail;
}

const context = (over: Partial<OmsEditContext> = {}): OmsEditContext => ({
  orderId: 'o1',
  editVersion: 'v1',
  stockStage: 'lines_only',
  money: { state: 'none', settlementNumber: null, codFeePercent: null },
  carrier: null,
  returned: [],
  ...over,
});

/** D-151: the one edit window; it loads the order itself. */
async function form(initial: OmsOrderDetail, ctx: Partial<OmsEditContext> = {}) {
  vi.spyOn(OmsApi, 'getOrder').mockResolvedValue(initial);
  vi.spyOn(OmsApi, 'editContext').mockResolvedValue(context(ctx));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui: ReactNode = (
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <OmsOrderEditWindow orderId="o1" onClose={() => undefined} />
        </ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
  render(ui);
  await screen.findByTestId('oms-edit-window');
}

const saveAndConfirm = async () => {
  fireEvent.click(screen.getByTestId('oms-edit-save'));
  fireEvent.click(await screen.findByRole('button', { name: /save changes/i }));
};

describe('owner 2026-12-12 the map pin follows the edited address', () => {
  it('picking another area removes the old pin and Save clears the old coordinates', async () => {
    const update = vi.spyOn(OmsApi, 'update').mockResolvedValue(order() as never);
    await form(order());
    expect(screen.getByTestId('pin')).toHaveTextContent('33.5,36.3');
    fireEvent.click(screen.getByRole('button', { name: 'pick other area' }));
    expect(screen.getByTestId('pin')).toHaveTextContent('no pin');
    await saveAndConfirm();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const body = update.mock.calls[0][1] as Record<string, unknown>;
    expect(body.city).toBe('Hasakah');
    // D-151: null removes the saved point, so the old one cannot stay behind.
    expect(body.shippingReceiverLat).toBeNull();
    expect(body.shippingReceiverLng).toBeNull();
  });

  it('re-picking the same area keeps the placed pin', async () => {
    await form(order());
    fireEvent.click(screen.getByRole('button', { name: 'pick same area' }));
    expect(screen.getByTestId('pin')).toHaveTextContent('33.5,36.3');
  });
});
