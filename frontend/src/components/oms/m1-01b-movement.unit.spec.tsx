// @vitest-environment jsdom
/**
 * M1-01b (D-127): movement labels with raw carrier text and staff-only comments (A1), the "Add movement
 * entry" modal (A2), the per-carrier webhook switch on the Carriers page (A3) and role gating (A4).
 */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi, type OmsOrderDetail, type OmsShippingMovementResult } from '../../api/oms';
import { ShippingApi, type ShippingProviderAdminView } from '../../api/shipping';
import { MOVEMENT_ENTRY_COMMENT_MAX, movementEntryBody } from '../../lib/oms-movement-entry';
import { WMS_UI_LANGUAGE_STORAGE_KEY } from '../../lib/ui-i18n';
import { CarrierWebhookSwitch } from '../shipping/CarrierWebhookSwitch';
import { ToastProvider } from '../ToastProvider';
import { AddMovementEntryModal } from './AddMovementEntryModal';
import { OmsShipmentMovementPanel } from './OmsShipmentMovementPanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

const LABELS = [
  { key: 'contacted_no_answer', ar: 'تم التواصل مع العميل ولم يتم الرد', en: 'Contacted the customer, no answer' },
  { key: 'delivery_postponed', ar: 'تم الاتفاق مع العميل على تأجيل التسليم', en: 'Delivery postponed by agreement with the customer' },
];

function movement(partial: Partial<OmsShippingMovementResult> = {}): OmsShippingMovementResult {
  return {
    providerCode: 'BABEL_EXPRESS',
    providerName: 'Babel Express',
    awb: 'AWB-1',
    events: [
      {
        timestamp: '2026-12-04T10:00:00.000Z',
        title: 'خرجت الشحنة للتسليم',
        originalDescription: 'خرجت الشحنة للتسليم',
        code: 'OutForDelivery',
        source: 'carrier',
        sourceKind: 'carrier',
        labelKey: 'babel_out_for_delivery',
        labelAr: 'خرجت للتسليم مع المندوب',
        labelEn: 'Out for delivery with the courier',
        recordedOnly: false,
        color: 'info',
      },
      {
        timestamp: '2026-12-04T09:00:00.000Z',
        title: 'تم التواصل مع العميل ولم يتم الرد',
        notes: 'customer asked to call after 5pm',
        source: 'emdad',
        sourceKind: 'staff',
        labelKey: 'contacted_no_answer',
        labelAr: 'تم التواصل مع العميل ولم يتم الرد',
        labelEn: 'Contacted the customer, no answer',
        recordedOnly: false,
        color: 'info',
      },
      {
        timestamp: '2026-12-03T09:00:00.000Z',
        title: 'تم تسليم الشحنة',
        originalDescription: 'تم تسليم الشحنة',
        code: 'Delivered',
        source: 'carrier',
        sourceKind: 'catchup',
        labelKey: 'babel_delivered',
        labelAr: 'تم التسليم بنجاح',
        labelEn: 'Delivered successfully',
        recordedOnly: true,
        color: 'success',
      },
    ],
    canAddEntry: true,
    staffLabels: LABELS,
    ...partial,
  };
}

const order = { id: 'o-1', trackingNumber: 'AWB-1', carrier: null, shippingCarrierName: null } as unknown as OmsOrderDetail;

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

describe('M1-01b A1 the admin movement panel', () => {
  it('M1-01b A1 shows the EMDAD label, the raw carrier text (muted), the staff-only comment and the Not applied tag', async () => {
    renderPanel(movement());
    const rows = await screen.findAllByTestId('movement-entry');
    expect(rows).toHaveLength(3);

    // Carrier entry: label first, the carrier's own words small and muted, source Carrier.
    expect(within(rows[0]).getByTestId('movement-label')).toHaveTextContent('Out for delivery with the courier');
    expect(within(rows[0]).getByTestId('movement-raw')).toHaveTextContent('خرجت الشحنة للتسليم');
    expect(within(rows[0]).getByTestId('movement-raw').className).toContain('text-text-muted');
    expect(within(rows[0]).getByTestId('movement-source')).toHaveTextContent('Carrier');
    expect(within(rows[0]).queryByTestId('movement-not-applied')).toBeNull();

    // Staff entry: label, source Staff, the comment marked Staff only, no raw carrier text.
    expect(within(rows[1]).getByTestId('movement-label')).toHaveTextContent('Contacted the customer, no answer');
    expect(within(rows[1]).getByTestId('movement-source')).toHaveTextContent('Staff');
    expect(within(rows[1]).getByTestId('movement-staff-comment')).toHaveTextContent('Staff only');
    expect(within(rows[1]).getByTestId('movement-staff-comment')).toHaveTextContent('customer asked to call after 5pm');
    expect(within(rows[1]).queryByTestId('movement-raw')).toBeNull();

    // Catch-up entry that was stored only: source Catch-up sync and the Not applied tag.
    expect(within(rows[2]).getByTestId('movement-source')).toHaveTextContent('Catch-up sync');
    expect(within(rows[2]).getByTestId('movement-not-applied')).toHaveTextContent('Not applied');
    expect(screen.getAllByTestId('movement-not-applied')).toHaveLength(1);
  });

  it('M1-01b A1 shows the Arabic label when the page is in Arabic', async () => {
    window.localStorage.setItem(WMS_UI_LANGUAGE_STORAGE_KEY, 'AR');
    renderPanel(movement());
    const rows = await screen.findAllByTestId('movement-entry');
    expect(within(rows[0]).getByTestId('movement-label')).toHaveTextContent('خرجت للتسليم مع المندوب');
    expect(within(rows[0]).getByTestId('movement-source')).toHaveTextContent('شركة الشحن');
    expect(within(rows[2]).getByTestId('movement-not-applied')).toHaveTextContent('غير مطبّقة');
  });

  it('M1-01b A1 an old payload without labels still shows the carrier title', async () => {
    renderPanel(
      movement({ events: [{ timestamp: '2026-12-04T10:00:00.000Z', title: 'Old title', source: 'carrier' }] }),
    );
    expect(await screen.findByTestId('movement-label')).toHaveTextContent('Old title');
    expect(screen.queryByTestId('movement-raw')).toBeNull();
  });
});

describe('M1-01b A2 the Add movement entry modal', () => {
  it('M1-01b A2 a movement must be chosen; the comment is limited to 500 characters; it sends { labelKey, comment }', () => {
    const onConfirm = vi.fn();
    render(<AddMovementEntryModal open labels={LABELS} onConfirm={onConfirm} onClose={() => undefined} />);
    const confirm = screen.getByTestId('add-movement-entry-confirm');
    expect(confirm).toBeDisabled();
    expect(screen.getByTestId('add-movement-entry-comment')).toHaveAttribute('maxlength', String(MOVEMENT_ENTRY_COMMENT_MAX));
    expect(MOVEMENT_ENTRY_COMMENT_MAX).toBe(500);
    // The list shows the English labels of the server.
    expect(within(screen.getByTestId('add-movement-entry-label')).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Choose a movement…',
      'Contacted the customer, no answer',
      'Delivery postponed by agreement with the customer',
      'Other movement (type it)',
    ]);

    fireEvent.change(screen.getByTestId('add-movement-entry-label'), { target: { value: 'delivery_postponed' } });
    fireEvent.change(screen.getByTestId('add-movement-entry-comment'), { target: { value: 'Friday please' } });
    expect(confirm).not.toBeDisabled();
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith('delivery_postponed', 'Friday please');
  });

  it('M1-01b A2 the request body is trimmed and limited; an empty comment is left out', () => {
    expect(movementEntryBody('contacted_no_answer', '  rang twice  ')).toEqual({ labelKey: 'contacted_no_answer', comment: 'rang twice' });
    expect(movementEntryBody('contacted_no_answer', '   ')).toEqual({ labelKey: 'contacted_no_answer' });
    expect(movementEntryBody('contacted_no_answer', undefined)).toEqual({ labelKey: 'contacted_no_answer' });
    expect(movementEntryBody('contacted_no_answer', 'x'.repeat(900)).comment).toHaveLength(500);
  });

  it('M1-01b A2 the panel button opens the modal and posts the entry to the API', async () => {
    const add = vi.spyOn(OmsApi, 'addMovementEntry').mockResolvedValue({} as OmsOrderDetail);
    renderPanel(movement());
    fireEvent.click(await screen.findByTestId('add-movement-entry-button'));
    fireEvent.change(screen.getByTestId('add-movement-entry-label'), { target: { value: 'contacted_no_answer' } });
    fireEvent.change(screen.getByTestId('add-movement-entry-comment'), { target: { value: ' no answer ' } });
    fireEvent.click(screen.getByTestId('add-movement-entry-confirm'));
    await waitFor(() => expect(add).toHaveBeenCalledWith('o-1', 'contacted_no_answer', ' no answer '));
  });
});

const provider = (partial: Partial<ShippingProviderAdminView> = {}): ShippingProviderAdminView => ({
  code: 'FATIH_CARGO',
  name: 'Fatih Cargo',
  enabled: true,
  status: 'connected',
  connected: true,
  usernameMasked: 'fc***',
  connectedBy: null,
  lastTestedAt: null,
  lastTestStatus: null,
  lastErrorSafe: null,
  webhookRegistered: true,
  supportsWebhooks: true,
  webhooksEnabled: true,
  ...partial,
});

function renderSwitch(p: ShippingProviderAdminView, canMutate = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <CarrierWebhookSwitch provider={p} canMutate={canMutate} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('M1-01b A3 the carriers page webhook switch', () => {
  it('M1-01b A3 a reason of at least 3 characters is required, then it calls PATCH with { enabled: false, reason }', async () => {
    const set = vi.spyOn(ShippingApi, 'setProviderWebhooks').mockResolvedValue({ ok: true, code: 'FATIH_CARGO', enabled: false, changed: true });
    renderSwitch(provider());
    expect(screen.queryByTestId('carrier-webhook-off-badge')).toBeNull();
    fireEvent.click(screen.getByTestId('carrier-webhook-toggle'));
    const confirm = screen.getByTestId('carrier-webhook-confirm');
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByTestId('carrier-webhook-reason'), { target: { value: 'ab' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByTestId('carrier-webhook-reason'), { target: { value: ' carrier sends wrong statuses ' } });
    expect(confirm).not.toBeDisabled();
    expect(set).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(set).toHaveBeenCalledWith('FATIH_CARGO', { enabled: false, reason: 'carrier sends wrong statuses' }),
    );
  });

  it('M1-01b A3 an off carrier shows the warning badge and offers to switch on (also with a reason)', async () => {
    const set = vi.spyOn(ShippingApi, 'setProviderWebhooks').mockResolvedValue({ ok: true, code: 'FATIH_CARGO', enabled: true, changed: true });
    renderSwitch(provider({ webhooksEnabled: false }));
    expect(screen.getByTestId('carrier-webhook-off-badge')).toHaveTextContent('Webhooks off');
    expect(screen.getByTestId('carrier-webhook-switch')).toHaveTextContent('never change an order');
    fireEvent.click(screen.getByTestId('carrier-webhook-toggle'));
    fireEvent.change(screen.getByTestId('carrier-webhook-reason'), { target: { value: 'carrier fixed their data' } });
    fireEvent.click(screen.getByTestId('carrier-webhook-confirm'));
    await waitFor(() => expect(set).toHaveBeenCalledWith('FATIH_CARGO', { enabled: true, reason: 'carrier fixed their data' }));
  });

  it('M1-01b A3 a provider list without the field counts as on (an older server)', () => {
    renderSwitch(provider({ webhooksEnabled: undefined }));
    expect(screen.queryByTestId('carrier-webhook-off-badge')).toBeNull();
  });
});

describe('M1-01b A4 role gating', () => {
  it('M1-01b A4 the add button is hidden when the server does not allow an entry (not dispatched, read-only role)', async () => {
    renderPanel(movement({ canAddEntry: false, staffLabels: undefined }));
    await screen.findAllByTestId('movement-entry');
    expect(screen.queryByTestId('add-movement-entry-button')).toBeNull();
    expect(screen.queryByTestId('add-movement-entry-dialog')).toBeNull();
  });

  it('M1-01b A4 the carrier switch button is hidden for roles that may not change it', () => {
    renderSwitch(provider(), false);
    expect(screen.getByTestId('carrier-webhook-switch')).toBeInTheDocument();
    expect(screen.queryByTestId('carrier-webhook-toggle')).toBeNull();
    cleanup();
    renderSwitch(provider({ webhooksEnabled: false }), false);
    expect(screen.getByTestId('carrier-webhook-off-badge')).toBeInTheDocument();
    expect(screen.queryByTestId('carrier-webhook-toggle')).toBeNull();
  });
});
