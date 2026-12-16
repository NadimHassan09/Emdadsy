// @vitest-environment jsdom
/**
 * Client 2026-12-16: after confirming a carrier shipment there was no way to get the waybills of the
 * orders just shipped, so staff printed them one by one and some were printed twice or forgotten.
 * The dialog that follows Confirm, walked through as staff use it:
 * - it checks by itself which waybills can print (Sila sends its tracking number 1-2 min later), so
 *   nobody has to guess when to try again;
 * - it downloads the ready ones, then only the rest when they arrive, never the same one twice;
 * - orders whose confirm failed are listed with the reason, so none is lost when the window closes.
 */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const downloadWaybillsPdf = vi.fn();
const waybillReadiness = vi.fn();
vi.mock('../../api/oms', () => ({
  OmsApi: {
    downloadWaybillsPdf: (...a: unknown[]) => downloadWaybillsPdf(...a),
    waybillReadiness: (...a: unknown[]) => waybillReadiness(...a),
  },
}));
const toast = { success: vi.fn(), error: vi.fn() };
vi.mock('../ToastProvider', () => ({ useToast: () => toast }));

import { ShippedWaybillsDialog } from './ShippedWaybillsDialog';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const ready = (id: string) => ({ orderId: id, orderNumber: `OMS-${id.toUpperCase()}`, printable: true, reason: null });
const waiting = (id: string) => ({ orderId: id, orderNumber: `OMS-${id.toUpperCase()}`, printable: false, reason: 'awaiting_carrier_tracking' });
const file = (count: number) => ({ count, skipped: {}, requested: count, limit: 500 });

function show(props: Partial<Parameters<typeof ShippedWaybillsDialog>[0]> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const onClose = vi.fn();
  render(<ShippedWaybillsDialog orderIds={['a', 'b']} isArabic onClose={onClose} pollMs={40} {...props} />, { wrapper: wrap });
  return { onClose };
}
const button = () => screen.getByTestId('shipped-waybills-download');
const status = () => screen.getByTestId('shipped-waybills-status');

describe('ShippedWaybillsDialog — the waybills of the orders just confirmed', () => {
  it('SW1: closed when there are no orders', () => {
    show({ orderIds: [] });
    expect(screen.queryByTestId('shipped-waybills-dialog')).toBeNull();
    expect(waybillReadiness).not.toHaveBeenCalled();
  });

  it('SW2: all ready → says so, downloads both in one file, then offers "download again" only', async () => {
    waybillReadiness.mockResolvedValue([ready('a'), ready('b')]);
    downloadWaybillsPdf.mockResolvedValue(file(2));
    show();
    expect(screen.getByText('تم تأكيد اكتمال الشحن لـ 2 طلب')).toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveTextContent('البوالص جاهزة: 2'));
    expect(button()).toHaveTextContent('تحميل البوالص (2)');
    fireEvent.click(button());
    await waitFor(() => expect(downloadWaybillsPdf).toHaveBeenCalledWith(['a', 'b'], 'download'));
    await waitFor(() => expect(status()).toHaveTextContent('تم تحميل كل البوالص (2)'));
    expect(button()).toHaveTextContent('تحميل مرة أخرى (2)');
  });

  it('SW3: Sila still sending one number → checks by itself, downloads the ready one, then only the rest', async () => {
    waybillReadiness.mockResolvedValueOnce([ready('a'), waiting('b')]).mockResolvedValue([ready('a'), waiting('b')]);
    downloadWaybillsPdf.mockResolvedValue(file(1));
    show();
    await waitFor(() => expect(status()).toHaveTextContent('جاهزة 1 من 2'));
    expect(status()).toHaveTextContent('OMS-B');
    expect(status()).toHaveTextContent('بانتظار رقم التتبع من شركة الشحن');
    expect(button()).toHaveTextContent('تحميل البوالص (1)');
    fireEvent.click(button());
    await waitFor(() => expect(downloadWaybillsPdf).toHaveBeenLastCalledWith(['a'], 'download'));
    // While B waits, the button never offers A again (Chrome walk-through: it said "download again").
    await waitFor(() => expect(button()).toHaveTextContent('بانتظار رقم التتبع (1)'));
    expect(button()).toBeDisabled();
    expect(status()).toHaveTextContent('تم تحميل 1 من 2');

    // Sila's webhook arrives; the next check finds it without anyone pressing anything.
    waybillReadiness.mockResolvedValue([ready('a'), ready('b')]);
    await waitFor(() => expect(button()).toHaveTextContent('تحميل المتبقية (1)'), { timeout: 2000 });
    expect(status()).toHaveTextContent('وصلت البقية: 1 جاهزة للتحميل');
    expect(screen.queryByTestId('shipped-waybills-note')).toBeNull(); // the old "1 ready" note is gone
    fireEvent.click(button());
    await waitFor(() => expect(downloadWaybillsPdf).toHaveBeenLastCalledWith(['b'], 'download')); // never 'a' again
    await waitFor(() => expect(status()).toHaveTextContent('تم تحميل كل البوالص (2)'));
  });

  it('SW4: nothing ready yet → the button waits (disabled) and turns on when the numbers arrive', async () => {
    waybillReadiness.mockResolvedValue([waiting('a'), waiting('b')]);
    show();
    await waitFor(() => expect(status()).toHaveTextContent('جاهزة 0 من 2'));
    expect(button()).toBeDisabled();
    expect(status()).toHaveTextContent('يمكنك إغلاق النافذة'); // where to find them later
    waybillReadiness.mockResolvedValue([ready('a'), ready('b')]);
    await waitFor(() => expect(button()).not.toBeDisabled(), { timeout: 2000 });
    expect(button()).toHaveTextContent('تحميل البوالص (2)');
  });

  it('SW5: once everything is ready the checking stops', async () => {
    waybillReadiness.mockResolvedValue([ready('a'), ready('b')]);
    show();
    await waitFor(() => expect(status()).toHaveTextContent('البوالص جاهزة: 2'));
    const calls = waybillReadiness.mock.calls.length;
    await new Promise((r) => setTimeout(r, 200)); // 5 intervals
    expect(waybillReadiness.mock.calls.length).toBe(calls);
  });

  it('SW6: orders whose confirm failed are listed with the reason and where to retry', async () => {
    waybillReadiness.mockResolvedValue([ready('a')]);
    show({ orderIds: ['a'], failures: [{ orderNumber: 'OMS-9', message: 'Send Shipment successfully first.' }] });
    const failed = await screen.findByTestId('shipped-waybills-failed');
    expect(failed).toHaveTextContent('تعذر تأكيد اكتمال الشحن لـ 1 طلب');
    expect(failed).toHaveTextContent('OMS-9');
    expect(failed).toHaveTextContent('Send Shipment successfully first.');
  });

  it('SW7: a server error shows once, in Arabic only, in the dialog (no toast)', async () => {
    waybillReadiness.mockResolvedValue([ready('a'), ready('b')]);
    downloadWaybillsPdf.mockRejectedValue(
      new Error("No shipping labels for the selected orders: 2 waiting for the carrier's tracking number. / لا توجد بوالص للطلبات المحددة: 2 بانتظار رقم التتبع من شركة الشحن."),
    );
    show();
    await waitFor(() => expect(button()).not.toBeDisabled());
    fireEvent.click(button());
    const note = await screen.findByTestId('shipped-waybills-note');
    expect(note).toHaveTextContent('لا توجد بوالص للطلبات المحددة');
    expect(note).not.toHaveTextContent('No shipping labels');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('SW8: Print sends the same orders; Close closes', async () => {
    waybillReadiness.mockResolvedValue([ready('a')]);
    downloadWaybillsPdf.mockResolvedValue(file(1));
    const { onClose } = show({ orderIds: ['a'], isArabic: false });
    await waitFor(() => expect(button()).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: /print/i }));
    await waitFor(() => expect(downloadWaybillsPdf).toHaveBeenCalledWith(['a'], 'print'));
    const closeButtons = screen.getAllByRole('button', { name: 'Close' }); // the dialog's ✕ and the footer button
    fireEvent.click(closeButtons[closeButtons.length - 1]);
    expect(onClose).toHaveBeenCalled();
  });
});
