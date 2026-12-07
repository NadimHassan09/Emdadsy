// @vitest-environment jsdom
/** D-137: hide bare carrier status codes (1) and the one-off custom movement (2). */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi, type OmsOrderDetail, type OmsShipmentMovementEvent, type OmsShippingMovementResult } from '../../api/oms';
import { movementEntryBody, movementRawCarrierText } from '../../lib/oms-movement-entry';
import { ToastProvider } from '../ToastProvider';
import { AddMovementEntryModal } from './AddMovementEntryModal';
import { OmsShipmentMovementPanel } from './OmsShipmentMovementPanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

const LABELS = [{ key: 'delivery_postponed', ar: 'تأجيل', en: 'Delivery postponed' }];

const carrier = (raw: string): OmsShipmentMovementEvent => ({
  timestamp: '2026-12-04T10:00:00.000Z',
  title: raw,
  originalDescription: raw,
  source: 'carrier',
  sourceKind: 'carrier',
  labelKey: 'generic_in_transit',
  labelAr: 'الشحنة في الطريق',
  labelEn: 'The shipment is on its way',
});

describe('D-137.1 raw carrier text', () => {
  it.each(['shipped', 'processing', 'IN_TRANSIT', 'out-for-delivery', 'Delivered', 'ofd2'])(
    'a bare status code is hidden: %s',
    (code) => {
      expect(movementRawCarrierText(carrier(code))).toBeNull();
    },
  );

  it.each(['Customer not answering', 'خرجت الشحنة للتسليم', 'out for delivery', 'تم التسليم 123'])(
    'a real message is kept: %s',
    (text) => {
      expect(movementRawCarrierText(carrier(text))).toBe(text);
    },
  );

  it('staff entries still have no raw text', () => {
    expect(movementRawCarrierText({ ...carrier('Customer not answering'), source: 'emdad', sourceKind: 'staff' })).toBeNull();
  });
});

describe('D-137.2 custom one-off movement', () => {
  it('the request body carries the custom text (trimmed) and never a label key', () => {
    expect(movementEntryBody({ customLabel: '  Parcel re-labelled ' }, ' note ')).toEqual({
      customLabel: 'Parcel re-labelled',
      comment: 'note',
    });
    expect(movementEntryBody({ customLabel: 'Parcel re-labelled' }, '')).toEqual({ customLabel: 'Parcel re-labelled' });
  });

  it('the modal switches between the list and the custom text; Confirm is disabled until valid', () => {
    const onConfirm = vi.fn();
    render(<AddMovementEntryModal open labels={LABELS} onConfirm={onConfirm} onClose={() => undefined} />);
    const confirm = screen.getByTestId('add-movement-entry-confirm');
    const select = screen.getByTestId('add-movement-entry-label');
    expect(screen.queryByTestId('add-movement-entry-custom')).toBeNull();

    fireEvent.change(select, { target: { value: '__custom__' } });
    const input = screen.getByTestId('add-movement-entry-custom');
    expect(confirm).toBeDisabled();
    fireEvent.change(input, { target: { value: ' ab ' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(input, { target: { value: '  Parcel re-labelled  ' } });
    expect(confirm).not.toBeDisabled();
    fireEvent.change(screen.getByTestId('add-movement-entry-comment'), { target: { value: 'internal' } });
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith({ customLabel: 'Parcel re-labelled' }, 'internal');

    // Back to the list: the custom field goes away and a listed movement is sent as a key.
    fireEvent.change(select, { target: { value: 'delivery_postponed' } });
    expect(screen.queryByTestId('add-movement-entry-custom')).toBeNull();
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenLastCalledWith('delivery_postponed', 'internal');
  });

  it('the modal offers the Arabic "other movement" choice', () => {
    render(<AddMovementEntryModal open isArabic labels={LABELS} onConfirm={() => undefined} onClose={() => undefined} />);
    expect(within(screen.getByTestId('add-movement-entry-label')).getByText('حركة أخرى (اكتبها)')).toBeInTheDocument();
  });

  it('the panel posts the custom text and renders a custom entry as its title with the Staff chip', async () => {
    const result: OmsShippingMovementResult = {
      providerCode: 'BABEL_EXPRESS',
      providerName: 'Babel Express',
      awb: 'AWB-1',
      events: [
        {
          timestamp: '2026-12-04T09:00:00.000Z',
          title: 'Parcel re-labelled',
          source: 'emdad',
          sourceKind: 'staff',
          labelKey: 'custom_movement',
          labelAr: 'Parcel re-labelled',
          labelEn: 'Parcel re-labelled',
        },
      ],
      canAddEntry: true,
      staffLabels: LABELS,
    };
    vi.spyOn(OmsApi, 'getShippingMovement').mockResolvedValue(result);
    const add = vi.spyOn(OmsApi, 'addMovementEntry').mockResolvedValue({} as OmsOrderDetail);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <OmsShipmentMovementPanel order={{ id: 'o-1', trackingNumber: 'AWB-1' } as unknown as OmsOrderDetail} />
        </ToastProvider>
      </QueryClientProvider>,
    );
    const row = await screen.findByTestId('movement-entry');
    expect(within(row).getByTestId('movement-label')).toHaveTextContent('Parcel re-labelled');
    expect(within(row).getByTestId('movement-source')).toHaveTextContent('Staff');

    fireEvent.click(screen.getByTestId('add-movement-entry-button'));
    fireEvent.change(screen.getByTestId('add-movement-entry-label'), { target: { value: '__custom__' } });
    fireEvent.change(screen.getByTestId('add-movement-entry-custom'), { target: { value: 'Waiting at gate' } });
    fireEvent.click(screen.getByTestId('add-movement-entry-confirm'));
    await waitFor(() => expect(add).toHaveBeenCalledWith('o-1', { customLabel: 'Waiting at gate' }, ''));
  });
});
