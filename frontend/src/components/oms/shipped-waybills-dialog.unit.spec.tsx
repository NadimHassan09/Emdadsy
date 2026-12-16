// @vitest-environment jsdom
/**
 * Client 2026-12-16: after confirming a carrier shipment there was no way to get the waybills of the
 * orders just shipped. The dialog that follows Confirm downloads them in one file; a carrier waybill
 * whose tracking number has not come yet (Sila: a minute or two) is named, and he can try again.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const downloadWaybillsPdf = vi.fn();
vi.mock('../../api/oms', () => ({ OmsApi: { downloadWaybillsPdf: (...a: unknown[]) => downloadWaybillsPdf(...a) } }));
const toast = { success: vi.fn(), error: vi.fn() };
vi.mock('../ToastProvider', () => ({ useToast: () => toast }));

import { ShippedWaybillsDialog } from './ShippedWaybillsDialog';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const SILA_WAITING =
  "No shipping labels for the selected orders: 2 waiting for the carrier's tracking number. / لا توجد بوالص للطلبات المحددة: 2 بانتظار رقم التتبع من شركة الشحن.";

describe('ShippedWaybillsDialog — the waybills of the orders just confirmed', () => {
  it('SW1: closed when there are no orders', () => {
    render(<ShippedWaybillsDialog orderIds={[]} isArabic onClose={() => {}} />);
    expect(screen.queryByTestId('shipped-waybills-dialog')).toBeNull();
  });

  it('SW2: says how many were confirmed and downloads exactly those orders in one file', async () => {
    downloadWaybillsPdf.mockResolvedValue({ count: 2, skipped: {}, requested: 2, limit: 500 });
    render(<ShippedWaybillsDialog orderIds={['a', 'b']} isArabic onClose={() => {}} />);
    expect(screen.getByText('تم تأكيد اكتمال الشحن لـ 2 طلب')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('shipped-waybills-download'));
    await waitFor(() => expect(downloadWaybillsPdf).toHaveBeenCalledWith(['a', 'b'], 'download'));
    expect(await screen.findByTestId('shipped-waybills-note')).toHaveTextContent('تم تجهيز 2 بوالص');
  });

  it('SW3: Sila has not sent its numbers yet → the reason in Arabic only, the dialog stays, and a retry works', async () => {
    downloadWaybillsPdf.mockRejectedValueOnce(new Error(SILA_WAITING));
    const onClose = vi.fn();
    render(<ShippedWaybillsDialog orderIds={['a', 'b']} isArabic onClose={onClose} />);
    fireEvent.click(screen.getByTestId('shipped-waybills-download'));
    const note = await screen.findByTestId('shipped-waybills-note');
    expect(note).toHaveTextContent('لا توجد بوالص للطلبات المحددة: 2 بانتظار رقم التتبع من شركة الشحن.');
    expect(note).not.toHaveTextContent('No shipping labels');
    expect(onClose).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled(); // shown once, in the dialog

    downloadWaybillsPdf.mockResolvedValueOnce({ count: 2, skipped: {}, requested: 2, limit: 500 });
    fireEvent.click(screen.getByTestId('shipped-waybills-download'));
    await waitFor(() => expect(screen.getByTestId('shipped-waybills-note')).toHaveTextContent('تم تجهيز 2 بوالص'));
  });

  it('SW4: one ready and one still waiting → the file holds the ready one and the note names the other', async () => {
    downloadWaybillsPdf.mockResolvedValue({ count: 1, skipped: { awaiting_carrier_tracking: 1 }, requested: 2, limit: 500 });
    render(<ShippedWaybillsDialog orderIds={['a', 'b']} isArabic={false} onClose={() => {}} />);
    fireEvent.click(screen.getByTestId('shipped-waybills-download'));
    expect(await screen.findByTestId('shipped-waybills-note')).toHaveTextContent(
      "1 waybill ready. 1 skipped: 1 waiting for the carrier's tracking number.",
    );
  });

  it('SW5: Print sends the same orders for printing; Close closes', async () => {
    downloadWaybillsPdf.mockResolvedValue({ count: 1, skipped: {}, requested: 1, limit: 500 });
    const onClose = vi.fn();
    render(<ShippedWaybillsDialog orderIds={['a']} isArabic={false} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: /print/i }));
    await waitFor(() => expect(downloadWaybillsPdf).toHaveBeenCalledWith(['a'], 'print'));
    const closeButtons = screen.getAllByRole('button', { name: 'Close' }); // the dialog's ✕ and the footer button
    fireEvent.click(closeButtons[closeButtons.length - 1]);
    expect(onClose).toHaveBeenCalled();
  });
});
