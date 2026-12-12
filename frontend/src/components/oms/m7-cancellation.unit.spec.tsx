// @vitest-environment jsdom
/** Milestone 7: cancel dialog, revert dialog and the cancellation panel (FIN-0181, FIN-0183, FIN-0185, FIN-0193, FIN-0197, FIN-0216). */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { notificationText } from '../../../../shared/design-system-next/lib/notification-text';
import { adminNotificationHref } from '../../modules/notifications/notification-links';

import { LocationsApi } from '../../api/locations';
import { OmsApi, type OmsOrderCancellation, type OmsRevertCancelPreview } from '../../api/oms';
import { isOmsAdminCancellableStatus, isOmsAdminSingleCancellableStatus } from '../../lib/oms-order-cancel';
import { ToastProvider } from '../ToastProvider';
import { CancelOrderModal } from './CancelOrderModal';
import { OmsCancellationPanel } from './OmsCancellationPanel';
import { RevertCancelModal } from './RevertCancelModal';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}

const record = (over: Partial<OmsOrderCancellation> = {}): OmsOrderCancellation => ({
  id: 'c-1',
  actorKind: 'staff',
  actorId: 'u-1',
  source: 'cancel',
  reason: 'customer changed address',
  // M1-01 (D-127): was 'shipped'; OMS 'shipped' is no longer written, Out for delivery is out_for_delivery.
  omsStatusBefore: 'out_for_delivery',
  outboundStatusBefore: 'shipped',
  deliveredBefore: false,
  stockState: 'awaiting_return',
  stockMovements: [{ productId: 'p-1', lotId: null, locationId: 'L1', quantity: '2' }],
  stockRestoredAt: null,
  codStatusBefore: 'pending',
  codInvalidated: true,
  shipment: { providerCode: 'FATIH_CARGO', status: 'created', awb: 'AWB-1' },
  liveShipment: true,
  shipmentReviewedAt: null,
  shipmentReviewNote: null,
  carrierCancelRequested: false,
  carrierCancelResult: null,
  createdAt: '2026-12-04T10:00:00Z',
  revertedAt: null,
  revertReason: null,
  locations: { L1: { name: 'A-01-01', warehouseId: 'w-1', usable: true } },
  ...over,
});

describe('Milestone 7 admin cancellation', () => {
  it('FIN-0181 the cancel dialog needs a reason of 3 characters, asks "Are you sure?" and sends the reason', async () => {
    const cancel = vi.spyOn(OmsApi, 'cancel').mockResolvedValue({} as never);
    const onDone = vi.fn();
    wrap(
      <CancelOrderModal
        open
        orders={[{ id: 'o-1', orderNumber: 'OMS-1', status: 'processing' }]}
        onClose={() => undefined}
        onDone={onDone}
      />,
    );
    const next = screen.getByTestId('cancel-order-continue');
    expect(next).toBeDisabled();
    fireEvent.change(screen.getByTestId('cancel-order-reason'), { target: { value: 'ab' } });
    expect(next).toBeDisabled();
    expect(screen.queryByTestId('cancel-order-carrier')).toBeNull();
    fireEvent.change(screen.getByTestId('cancel-order-reason'), { target: { value: ' wrong address ' } });
    fireEvent.click(next);
    expect(screen.getByTestId('cancel-order-sure')).toHaveTextContent('Are you sure? OMS-1 will be cancelled.');
    fireEvent.click(screen.getByTestId('cancel-order-confirm'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(cancel).toHaveBeenCalledWith('o-1', { reason: 'wrong address', alsoCancelAtCarrier: undefined });
  });

  it('FIN-0197 the carrier cancel is an option for an order with the carrier, sent with the cancel', async () => {
    const cancel = vi.spyOn(OmsApi, 'cancel').mockResolvedValue({} as never);
    wrap(
      <CancelOrderModal open orders={[{ id: 'o-2', orderNumber: 'OMS-2', status: 'out_for_delivery' }]} /* M1-01 (D-127): was 'shipped' */ onClose={() => undefined} onDone={() => undefined} />,
    );
    fireEvent.change(screen.getByTestId('cancel-order-reason'), { target: { value: 'customer refused' } });
    fireEvent.click(screen.getByTestId('cancel-order-carrier'));
    fireEvent.click(screen.getByTestId('cancel-order-continue'));
    fireEvent.click(screen.getByTestId('cancel-order-confirm'));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith('o-2', { reason: 'customer refused', alsoCancelAtCarrier: true }));
  });

  it('FIN-0216 a Delivered order is cancelled one at a time, with a warning naming the COD', () => {
    expect(isOmsAdminSingleCancellableStatus('delivered')).toBe(true);
    expect(isOmsAdminCancellableStatus('delivered')).toBe(false);
    for (const s of ['returned', 'cancelled', 'failed_delivery']) expect(isOmsAdminSingleCancellableStatus(s)).toBe(false);
    wrap(
      <CancelOrderModal open orders={[{ id: 'o-3', orderNumber: 'OMS-3', status: 'delivered' }]} onClose={() => undefined} onDone={() => undefined} />,
    );
    expect(screen.getByTestId('cancel-order-delivered-warning')).toHaveTextContent('COD will be invalidated');
    fireEvent.change(screen.getByTestId('cancel-order-reason'), { target: { value: 'paid twice' } });
    fireEvent.click(screen.getByTestId('cancel-order-continue'));
    expect(screen.getByTestId('cancel-order-sure')).toHaveTextContent('The COD will be invalidated.');
  });

  it('FIN-0181 a bulk cancel sends one reason for all orders', async () => {
    const bulk = vi.spyOn(OmsApi, 'cancelBulk').mockResolvedValue({ requested: 2, cancelled: 2, failed: 0 } as never);
    wrap(
      <CancelOrderModal
        open
        orders={[
          { id: 'a', orderNumber: 'OMS-A', status: 'processing' },
          { id: 'b', orderNumber: 'OMS-B', status: 'pending_approval' },
        ]}
        onClose={() => undefined}
        onDone={() => undefined}
      />,
    );
    fireEvent.change(screen.getByTestId('cancel-order-reason'), { target: { value: 'stock damaged' } });
    fireEvent.click(screen.getByTestId('cancel-order-continue'));
    expect(screen.getByTestId('cancel-order-sure')).toHaveTextContent('Are you sure? 2 orders will be cancelled.');
    fireEvent.click(screen.getByTestId('cancel-order-confirm'));
    await waitFor(() => expect(bulk).toHaveBeenCalledWith(['a', 'b'], 'stock damaged'));
  });

  it('FIN-0185 a revert with blockers lists each one and cannot continue', async () => {
    const preview: OmsRevertCancelPreview = {
      orderId: 'o-1',
      restoreTo: 'processing',
      hasRecord: true,
      reason: 'x',
      outboundStatus: 'picking',
      stockRowsToTakeAgain: 1,
      stockWaitingToComeBack: false,
      codStatusToRestore: 'pending',
      blockers: [
        { code: 'COD_CHANGED', message: 'The COD changed since the cancel (now pending).' },
        { code: 'STOCK_NOT_AVAILABLE', message: 'Not enough stock to take back at a location: needed 3, available 1.' },
      ],
      canRevert: false,
    };
    vi.spyOn(OmsApi, 'revertCancelPreview').mockResolvedValue(preview);
    wrap(<RevertCancelModal open order={{ id: 'o-1', orderNumber: 'OMS-1' }} onClose={() => undefined} onDone={() => undefined} />);
    const box = await screen.findByTestId('revert-cancel-blockers');
    expect(box).toHaveTextContent('The COD changed since the cancel');
    expect(box).toHaveTextContent('Not enough stock to take back');
    expect(screen.queryByTestId('revert-cancel-reason')).toBeNull();
    expect(screen.getByTestId('revert-cancel-continue')).toBeDisabled();
  });

  it('FIN-0185 a clear revert shows what comes back, needs a reason and asks "Are you sure?"', async () => {
    vi.spyOn(OmsApi, 'revertCancelPreview').mockResolvedValue({
      orderId: 'o-1',
      restoreTo: 'processing',
      hasRecord: true,
      reason: 'x',
      outboundStatus: 'picking',
      stockRowsToTakeAgain: 1,
      stockWaitingToComeBack: false,
      codStatusToRestore: 'pending',
      blockers: [],
      canRevert: true,
    });
    const revert = vi.spyOn(OmsApi, 'revertCancel').mockResolvedValue({} as never);
    const onDone = vi.fn();
    wrap(<RevertCancelModal open order={{ id: 'o-1', orderNumber: 'OMS-1' }} onClose={() => undefined} onDone={onDone} />);
    expect(await screen.findByTestId('revert-cancel-summary')).toHaveTextContent('The COD goes back to pending');
    expect(screen.getByTestId('revert-cancel-continue')).toBeDisabled();
    fireEvent.change(screen.getByTestId('revert-cancel-reason'), { target: { value: 'customer called back' } });
    fireEvent.click(screen.getByTestId('revert-cancel-continue'));
    expect(screen.getByTestId('revert-cancel-sure')).toHaveTextContent('Are you sure? OMS-1 goes back to');
    fireEvent.click(screen.getByTestId('revert-cancel-confirm'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(revert).toHaveBeenCalledWith('o-1', 'customer called back');
  });

  it('FIN-0183 an older cancel without a record reads "Reason not recorded"', async () => {
    vi.spyOn(OmsApi, 'cancellations').mockResolvedValue([]);
    wrap(<OmsCancellationPanel orderId="o-9" fallbackReason={null} role="super_admin" />);
    await waitFor(() => expect(screen.getByTestId('cancellation-reason')).toHaveTextContent('Reason not recorded'));
  });

  it('FIN-0193 FIN-0188 waiting stock and a live shipment: only managers get "Goods are back" and "Mark handled"', async () => {
    vi.spyOn(OmsApi, 'cancellations').mockResolvedValue([record()]);
    const restore = vi.spyOn(OmsApi, 'restoreCancelledStock').mockResolvedValue({});
    wrap(<OmsCancellationPanel orderId="o-1" role="wh_manager" />);
    expect(await screen.findByTestId('cancellation-reason')).toHaveTextContent('customer changed address');
    expect(screen.getByTestId('cancellation-stock')).toHaveTextContent('Waiting for the goods to come back');
    expect(screen.getByTestId('cancellation-live-shipment')).toHaveTextContent('AWB-1');
    expect(screen.getByTestId('cancellation-handled')).toBeDisabled();
    fireEvent.click(screen.getByTestId('goods-are-back'));
    fireEvent.click(screen.getByTestId('goods-are-back-continue'));
    fireEvent.click(screen.getByTestId('goods-are-back-confirm'));
    await waitFor(() => expect(restore).toHaveBeenCalledWith('o-1', undefined));
    cleanup();

    vi.spyOn(OmsApi, 'cancellations').mockResolvedValue([record()]);
    wrap(<OmsCancellationPanel orderId="o-1" role="finance" />);
    await screen.findByTestId('cancellation-live-shipment');
    expect(screen.queryByTestId('goods-are-back')).toBeNull();
    expect(screen.queryByTestId('cancellation-handled')).toBeNull();
  });

  it('FIN-0193 Q-32 a location that cannot hold stock must be replaced before "Goods are back" continues', async () => {
    vi.spyOn(OmsApi, 'cancellations').mockResolvedValue([
      record({ liveShipment: false, locations: { L1: { name: 'A-01-01', warehouseId: 'w-1', usable: false } } }),
    ]);
    vi.spyOn(LocationsApi, 'lookup').mockResolvedValue({ items: [], total: 0, limit: 100, offset: 0 });
    wrap(<OmsCancellationPanel orderId="o-1" role="super_admin" />);
    fireEvent.click(await screen.findByTestId('goods-are-back'));
    expect(screen.getByText(/cannot hold stock now/)).toBeInTheDocument();
    expect(screen.getByTestId('goods-are-back-continue')).toBeDisabled();
  });

  it('FIN-0186 the order page shows the carrier cost of a cancelled order with a live shipment as needing review', async () => {
    vi.spyOn(OmsApi, 'cancellations').mockResolvedValue([record()]);
    wrap(<OmsCancellationPanel orderId="o-1" role="wh_manager" carrierCostUsd="3.50" />);
    expect(await screen.findByTestId('cancelled-live-shipment-cost')).toHaveTextContent(
      'Carrier cost 3.50 USD on a cancelled order, needs review',
    );
    cleanup();
    wrap(<OmsCancellationPanel orderId="o-1" role="wh_manager" carrierCostUsd={null} />);
    expect(await screen.findByTestId('cancelled-live-shipment-cost')).toHaveTextContent('Carrier cost unknown: needs review');
    cleanup();
    // a user who may not see carrier costs gets no cost line
    wrap(<OmsCancellationPanel orderId="o-1" role="wh_manager" />);
    expect(await screen.findByTestId('cancellation-live-shipment')).toBeInTheDocument();
    expect(screen.queryByTestId('cancelled-live-shipment-cost')).toBeNull();
  });

  it('owner 2026-12-12: a cancelled order with a live shipment is a bell notification, not a banner on the orders page', async () => {
    const page = readFileSync(resolve(__dirname, '../../pages/OmsOrdersListPage.tsx'), 'utf8');
    expect(page).not.toMatch(/CancelledLiveShipmentsBanner|cancelled-live-shipments/);
    const n = {
      type: 'admin_oms_cancelled_live_shipment',
      title: 'Cancelled order still shipping',
      body: 'Acme: order OMS-2026-00001 was cancelled but its carrier shipment is still live.',
    };
    expect(notificationText(n, false).body).toBe(n.body);
    expect(notificationText(n, true).title).toBe('طلب ملغى ما زالت شحنته قائمة');
    expect(notificationText(n, true).body).toContain('OMS-2026-00001');
    expect(adminNotificationHref({ referenceType: 'oms_order', referenceId: 'o-1' } as never)).toBe('/orders/oms/o-1');
  });
});
