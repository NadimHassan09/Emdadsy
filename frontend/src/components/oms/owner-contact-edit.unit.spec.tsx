// @vitest-environment jsdom
/**
 * Recipient name and phone stay editable after shipping (D-133): the form sends no shipping keys when they
 * are unchanged, and warns that the carrier is not updated when a carrier shipment exists.
 */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi, type OmsOrderDetail } from '../../api/oms';
import { MSG_CARRIER_NOT_UPDATED_AR, MSG_CARRIER_NOT_UPDATED_EN } from '../../lib/oms-contact-edit';
import { ToastProvider } from '../ToastProvider';
import { OmsOrderFormModal } from './OmsOrderFormModal';

vi.mock('../../auth/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'super_admin', tenantCompanyId: 'co-1' } }),
}));
vi.mock('../DeliveryLocationMap', () => ({ DeliveryLocationMap: () => null }));
vi.mock('../CascadingAddressSelector', () => ({ CascadingAddressSelector: () => null }));
vi.mock('../../api/companies', () => ({ CompaniesApi: { list: async () => [] } }));
vi.mock('../../api/products', () => ({ ProductsApi: { list: async () => ({ items: [], total: 0 }) } }));
vi.mock('../../data/syria-address', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  // The address is not under test: accept the fixture address.
  validateSyrianAddressHierarchy: () => ({ valid: true }),
}));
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

function form(initial: OmsOrderDetail) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui: ReactNode = (
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <OmsOrderFormModal open mode="edit" initial={initial} onClose={() => undefined} onSaved={() => undefined} />
        </ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
  return render(ui);
}

const typeName = (v: string) =>
  fireEvent.change(screen.getByLabelText(/recipient name/i), { target: { value: v } });

describe('recipient contact edit', () => {
  it('a name-only edit sends no shipping keys', async () => {
    const update = vi.spyOn(OmsApi, 'update').mockResolvedValue(order() as never);
    form(order());
    typeName('Layla');
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const body = update.mock.calls[0][1] as Record<string, unknown>;
    expect(body.recipientName).toBe('Layla');
    expect(body).not.toHaveProperty('shippingPhoneCountry');
    expect(body).not.toHaveProperty('shippingReceiverLat');
    expect(body).not.toHaveProperty('shippingReceiverLng');
  });

  it('warns that the carrier is not updated when a carrier shipment exists and the name changed', () => {
    form(order({ linkedOutboundOrder: { hasCarrierShipment: true, trackingNumber: 'AWB1' } } as never));
    expect(screen.queryByTestId('carrier-not-updated-warning')).toBeNull();
    typeName('Layla');
    const warning = screen.getByTestId('carrier-not-updated-warning');
    expect(warning).toHaveTextContent(MSG_CARRIER_NOT_UPDATED_EN);
    expect(warning).toHaveTextContent(MSG_CARRIER_NOT_UPDATED_AR);
  });

  it('shows no warning when there is no carrier shipment', () => {
    form(order());
    typeName('Layla');
    expect(screen.queryByTestId('carrier-not-updated-warning')).toBeNull();
  });
});
