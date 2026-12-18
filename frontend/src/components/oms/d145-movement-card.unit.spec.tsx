// @vitest-environment jsdom
/**
 * D-145 (owner 2026-12-18): the admin shipment movement shows one "Latest" badge (on the newest applied
 * card), the delivery city on "reached the delivery city", and staff may share a comment with the client
 * (off by default). The card is the shared one the client portal renders too.
 */
import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi, type OmsOrderDetail, type OmsShippingMovementResult } from '../../api/oms';
import { movementEntryBody } from '../../lib/oms-movement-entry';
import { ToastProvider } from '../ToastProvider';
import { AddMovementEntryModal } from './AddMovementEntryModal';
import { OmsShipmentMovementPanel } from './OmsShipmentMovementPanel';
import { latestMovementIndex, movementHeadline } from '../../../../shared/design-system-next/lib/movement-card';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

const order = { id: 'o-1', trackingNumber: 'AWB-1', carrier: null, shippingCarrierName: null } as unknown as OmsOrderDetail;

function movement(): OmsShippingMovementResult {
  return {
    providerCode: 'manual',
    providerName: 'manual',
    awb: '',
    events: [
      // A catch-up copy that was not applied (newest): it must not get the badge.
      {
        timestamp: '2026-12-18T10:50:00.000Z',
        title: 'x',
        source: 'carrier',
        sourceKind: 'catchup',
        labelKey: 'generic_returned',
        labelAr: 'تم إرجاع الشحنة',
        labelEn: 'Returned',
        recordedOnly: true,
        notAppliedReason: 'stored_only',
        color: 'warning',
      },
      {
        timestamp: '2026-12-18T10:45:00.000Z',
        title: 'وصلت إلى مدينة التسليم',
        notes: 'deliver tomorrow morning',
        source: 'emdad',
        sourceKind: 'staff',
        actorName: 'Nadim Hassan',
        labelKey: 'arrived_delivery_city',
        labelAr: 'وصلت إلى مدينة التسليم',
        labelEn: 'Arrived at the delivery city',
        deliveryCity: 'حلب',
        location: 'أتارب, حلب',
        commentForClient: true,
        recordedOnly: false,
        color: 'info',
        removable: true,
        entryId: 's1',
      },
      {
        timestamp: '2026-12-18T10:40:00.000Z',
        title: 'الشحنة في طريقها إلى مدينة التسليم',
        source: 'emdad',
        sourceKind: 'staff',
        labelKey: 'in_transit_between_governorates',
        labelAr: 'الشحنة في طريقها إلى مدينة التسليم',
        labelEn: 'The shipment is on its way to the delivery city',
        recordedOnly: false,
        color: 'info',
      },
    ],
    canAddEntry: true,
    staffLabels: [{ key: 'arrived_delivery_city', ar: 'وصلت إلى مدينة التسليم', en: 'Arrived at the delivery city' }],
  };
}

function renderPanel(result: OmsShippingMovementResult) {
  vi.spyOn(OmsApi, 'getShippingMovement').mockResolvedValue(result);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <OmsShipmentMovementPanel order={order} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('D-145 admin movement cards', () => {
  it('D-145 exactly one "Latest" badge, on the newest applied card', async () => {
    renderPanel(movement());
    const rows = await screen.findAllByTestId('movement-entry');
    expect(rows).toHaveLength(3);
    expect(screen.getAllByTestId('movement-latest')).toHaveLength(1);
    expect(within(rows[1]).getByTestId('movement-latest')).toBeInTheDocument();
    expect(within(rows[0]).queryByTestId('movement-latest')).toBeNull();
  });

  it('D-145 "reached the delivery city" names the city in the title and on the location line; the staff name stays', async () => {
    renderPanel(movement());
    const rows = await screen.findAllByTestId('movement-entry');
    expect(within(rows[1]).getByTestId('movement-label')).toHaveTextContent('Arrived at the delivery city: حلب');
    expect(within(rows[1]).getByTestId('movement-location')).toHaveTextContent('أتارب, حلب');
    expect(within(rows[1]).getByTestId('movement-source')).toHaveTextContent('By Nadim Hassan');
    // A shared comment is marked as seen by the client, not "Staff only".
    expect(within(rows[1]).getByTestId('movement-staff-comment')).toHaveTextContent('Client sees it');
    // Date and time column.
    expect(within(rows[1]).getByTestId('movement-date').textContent).not.toBe('—');
    expect(within(rows[1]).getByTestId('movement-time').textContent).not.toBe('—');
  });

  it('D-145 the panel renders the shared movement card (one design for both portals)', () => {
    const src = readFileSync(resolve(__dirname, 'OmsShipmentMovementPanel.tsx'), 'utf8');
    expect(src).toContain("from '../../../../shared/design-system-next/lib/movement-card'");
    expect(src).toContain('<MovementCard');
  });

  it('D-145 helpers: the headline adds the city; the latest index skips not-applied cards', () => {
    expect(movementHeadline('وصلت إلى مدينة التسليم', 'حلب')).toBe('وصلت إلى مدينة التسليم: حلب');
    expect(movementHeadline('Out for delivery', null)).toBe('Out for delivery');
    expect(latestMovementIndex([{ recordedOnly: true }, { recordedOnly: false }])).toBe(1);
    expect(latestMovementIndex([{ recordedOnly: true }])).toBe(0);
    expect(latestMovementIndex([])).toBe(-1);
  });
});

describe('D-145 sharing a staff comment with the client', () => {
  it('D-145 the share box is off by default and only appears with a comment; ticking it sends commentForClient', () => {
    const onConfirm = vi.fn();
    render(
      <AddMovementEntryModal
        open
        labels={[{ key: 'arrived_delivery_city', ar: 'وصلت إلى مدينة التسليم', en: 'Arrived at the delivery city' }]}
        onConfirm={onConfirm}
        onClose={() => undefined}
      />,
    );
    fireEvent.change(screen.getByTestId('add-movement-entry-label'), { target: { value: 'arrived_delivery_city' } });
    expect(screen.queryByTestId('add-movement-entry-share')).toBeNull();
    fireEvent.change(screen.getByTestId('add-movement-entry-comment'), { target: { value: 'tomorrow morning' } });
    const share = screen.getByTestId('add-movement-entry-share') as HTMLInputElement;
    expect(share.checked).toBe(false);
    fireEvent.click(share);
    expect(screen.getByTestId('add-movement-entry-comment-hint')).toHaveTextContent('The client sees this comment');
    fireEvent.click(screen.getByTestId('add-movement-entry-confirm'));
    expect(onConfirm).toHaveBeenCalledWith('arrived_delivery_city', 'tomorrow morning', true);
  });

  it('D-145 the request body carries commentForClient only when ticked and a comment was typed', () => {
    expect(movementEntryBody('arrived_delivery_city', 'note', true)).toEqual({
      labelKey: 'arrived_delivery_city',
      comment: 'note',
      commentForClient: true,
    });
    expect(movementEntryBody('arrived_delivery_city', '  ', true)).toEqual({ labelKey: 'arrived_delivery_city' });
    expect(movementEntryBody('arrived_delivery_city', 'note')).toEqual({ labelKey: 'arrived_delivery_city', comment: 'note' });
  });

  it('D-145 the panel posts the share choice to the API', async () => {
    const add = vi.spyOn(OmsApi, 'addMovementEntry').mockResolvedValue({} as OmsOrderDetail);
    renderPanel(movement());
    fireEvent.click(await screen.findByTestId('add-movement-entry-button'));
    fireEvent.change(screen.getByTestId('add-movement-entry-label'), { target: { value: 'arrived_delivery_city' } });
    fireEvent.change(screen.getByTestId('add-movement-entry-comment'), { target: { value: 'call first' } });
    fireEvent.click(screen.getByTestId('add-movement-entry-share'));
    fireEvent.click(screen.getByTestId('add-movement-entry-confirm'));
    await waitFor(() => expect(add).toHaveBeenCalledWith('o-1', 'arrived_delivery_city', 'call first', true));
  });
});
