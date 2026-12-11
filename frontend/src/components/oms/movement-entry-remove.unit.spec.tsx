// @vitest-environment jsdom
/** Owner 2026-12-11: a trash button on staff movement entries, with a confirmation, removes the entry. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi, type OmsOrderDetail, type OmsShippingMovementResult } from '../../api/oms';
import { ToastProvider } from '../ToastProvider';
import { OmsShipmentMovementPanel } from './OmsShipmentMovementPanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

const staffEntry = {
  timestamp: '2026-12-11T10:00:00.000Z',
  title: 'Contacted the customer, no answer',
  source: 'emdad' as const,
  sourceKind: 'staff' as const,
  labelKey: 'contacted_no_answer',
  labelAr: 'تم التواصل مع العميل ولم يتم الرد',
  labelEn: 'Contacted the customer, no answer',
  entryId: '11111111-1111-4111-8111-111111111111',
  removable: true,
};
const carrierEvent = {
  timestamp: '2026-12-11T09:00:00.000Z',
  title: 'in transit',
  source: 'carrier' as const,
  sourceKind: 'carrier' as const,
  labelKey: 'generic_in_transit',
  labelAr: 'الشحنة في الطريق',
  labelEn: 'The shipment is on its way',
  entryId: '22222222-2222-4222-8222-222222222222',
  removable: false,
};

function renderPanel(canAddEntry: boolean) {
  const result = {
    events: [staffEntry, carrierEvent],
    canAddEntry,
    staffLabels: canAddEntry ? [{ key: 'delivery_postponed', ar: 'تأجيل', en: 'Delivery postponed', available: true }] : undefined,
  } as unknown as OmsShippingMovementResult;
  vi.spyOn(OmsApi, 'getShippingMovement').mockResolvedValue(result);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <OmsShipmentMovementPanel order={{ id: 'o-1', trackingNumber: 'AWB-1' } as unknown as OmsOrderDetail} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('Owner 2026-12-11 delete a movement entry', () => {
  it('only staff entries get a trash button; it asks first, then removes the entry by id', async () => {
    const remove = vi.spyOn(OmsApi, 'removeMovementEntry').mockResolvedValue({} as OmsOrderDetail);
    renderPanel(true);
    const rows = await screen.findAllByTestId('movement-entry');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByTestId('movement-remove')).toHaveAttribute('aria-label', 'Delete this movement entry');
    expect(within(rows[1]).queryByTestId('movement-remove')).toBeNull();

    fireEvent.click(within(rows[0]).getByTestId('movement-remove'));
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByTestId('movement-remove-dialog')).toHaveTextContent('Contacted the customer, no answer');
    fireEvent.click(screen.getByTestId('movement-remove-confirm'));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('o-1', staffEntry.entryId));
  });

  it('no trash button when this user may not change the movement', async () => {
    renderPanel(false);
    await screen.findAllByTestId('movement-entry');
    expect(screen.queryByTestId('movement-remove')).toBeNull();
  });
});
