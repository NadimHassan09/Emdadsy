// @vitest-environment jsdom
/**
 * M1-07 (D-131): the admin order form locks products and quantities with the server's reason (A1), warns
 * when a hand-typed COD amount is kept (A2), the carrier change is disabled with its reason after handover
 * (A3), and the order carries an "Edited by client" mark (A4).
 */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { OmsEditRules, OmsOrderDetail } from '../../api/oms';
import { ToastProvider } from '../ToastProvider';
import { OmsChangeCarrierControl } from './OmsChangeCarrier';
import { OmsOrderFormModal } from './OmsOrderFormModal';
import { OmsStatusBadge } from './OmsStatusBadge';

vi.mock('../../auth/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'super_admin', tenantCompanyId: 'co-1' } }),
}));
// The map and the address pickers are not under test (and need a browser map).
vi.mock('../DeliveryLocationMap', () => ({ DeliveryLocationMap: () => null }));
vi.mock('../CascadingAddressSelector', () => ({ CascadingAddressSelector: () => null }));
vi.mock('../../api/companies', () => ({ CompaniesApi: { list: async () => [] } }));
vi.mock('../../api/products', () => ({ ProductsApi: { list: async () => ({ items: [], total: 0 }) } }));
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

const LOCK_REASON = 'Products and quantities can no longer be changed: picking has started.';
const CARRIER_REASON = 'The carrier already has the parcel and cannot cancel it. Use the return flow.';

function rules(over: Partial<OmsEditRules> = {}): OmsEditRules {
  return {
    details: { editable: true, reason: null },
    lines: { editable: true, reason: null },
    carrierChange: { allowed: true, requiresCancel: false, reason: null },
    hasActiveShipment: false,
    ...over,
  };
}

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
    recipientPhone: '0944123456',
    city: 'Damascus',
    district: 'Damascus',
    addressLine1: 'Rawda',
    paymentMethod: 'COD',
    shippingFee: '0',
    currency: 'USD',
    codAmount: '7',
    codAmountManual: false,
    editRules: rules(),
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

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <ToastProvider>{ui}</ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

function form(initial: OmsOrderDetail) {
  return wrap(<OmsOrderFormModal open mode="edit" initial={initial} onClose={() => undefined} onSaved={() => undefined} />);
}

describe('M1-07 admin order form', () => {
  it('M1-07 A1 locks the products and quantities and shows the reason', () => {
    form(order({ editRules: rules({ lines: { editable: false, reason: LOCK_REASON } }) }));
    expect(screen.getByTestId('lines-locked-reason')).toHaveTextContent(LOCK_REASON);
    expect(screen.getByTestId('locked-lines')).toHaveTextContent('SKU-1');
    // No way to add or remove a line while locked.
    expect(screen.queryByRole('button', { name: /add line/i })).toBeNull();
  });

  it('M1-07 A1 offers the lines for editing before picking starts', () => {
    form(order());
    expect(screen.queryByTestId('lines-locked-reason')).toBeNull();
    expect(screen.getByRole('button', { name: /add line/i })).toBeInTheDocument();
  });

  // Owner 2026-12-12: the edit form has no COD, Currency or Subtotal field. Staff change the COD by
  // changing the product prices (the server brings the COD back to the products total).
  it('Owner 2026-12-12 the edit form has no COD amount, Currency or Subtotal field', () => {
    form(order({ codAmountManual: true }));
    expect(screen.queryByLabelText(/COD amount/i)).toBeNull();
    expect(screen.queryByLabelText(/^Currency$/i)).toBeNull();
    expect(screen.queryByText('Subtotal')).toBeNull();
    expect(screen.queryByTestId('cod-kept-warning')).toBeNull();
    expect(screen.getByTestId('cod-follows-prices')).toHaveTextContent(/change the product prices/i);
    // The shipping fee stays editable.
    expect(screen.getByLabelText(/Shipping fee/i)).toBeInTheDocument();
  });
});

describe('M1-07 carrier change', () => {
  it('M1-07 A3 is disabled with the reason after handover', () => {
    wrap(
      <OmsChangeCarrierControl
        order={{
          id: 'o1',
          status: 'out_for_delivery',
          editRules: rules({
            hasActiveShipment: true,
            carrierChange: { allowed: false, requiresCancel: false, reason: CARRIER_REASON },
          }),
        }}
        onChanged={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: /change carrier/i })).toBeDisabled();
    expect(screen.getByTestId('carrier-change-reason')).toHaveTextContent(CARRIER_REASON);
  });

  it('M1-07 A3 is enabled before handover and shows no reason', () => {
    wrap(
      <OmsChangeCarrierControl
        order={{
          id: 'o1',
          status: 'ready_to_ship',
          editRules: rules({ hasActiveShipment: true, carrierChange: { allowed: true, requiresCancel: true, reason: null } }),
        }}
        onChanged={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: /change carrier/i })).toBeEnabled();
    expect(screen.queryByTestId('carrier-change-reason')).toBeNull();
  });

  it('M1-07 A3 shows nothing when there is no carrier shipment to change', () => {
    wrap(<OmsChangeCarrierControl order={{ id: 'o1', status: 'processing', editRules: rules() }} onChanged={() => undefined} />);
    expect(screen.queryByTestId('change-carrier')).toBeNull();
  });
});

describe('M1-07 "Edited by client" mark', () => {
  it('M1-07 A4 shows the badge when the client edited the order', () => {
    render(<OmsStatusBadge status="confirmed_waiting_for_admin_approval" editedByClient />);
    expect(screen.getByTestId('edited-by-client')).toHaveTextContent('Edited by client');
  });

  it('M1-07 A4 shows it in Arabic and not when the order was not edited', () => {
    render(<OmsStatusBadge status="confirmed_waiting_for_admin_approval" editedByClient isArabic />);
    expect(screen.getByTestId('edited-by-client')).toHaveTextContent('عدّله العميل');
    cleanup();
    render(<OmsStatusBadge status="confirmed_waiting_for_admin_approval" />);
    expect(screen.queryByTestId('edited-by-client')).toBeNull();
  });
});
