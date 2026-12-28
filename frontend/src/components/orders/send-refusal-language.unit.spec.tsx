// @vitest-environment jsdom
/** D-168: a refused send says why in the language of the screen, in the box and in the message after "Send". */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OutboundApi, type OutboundOrder } from '../../api/outbound';
import { ToastProvider } from '../ToastProvider';
import { ShippingDetailsStageCard } from './ShippingDetailsStageCard';

vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: 'wh_manager' } }) }));
vi.mock('../shipping/CarrierShippingDetailsForm', () => ({ CarrierShippingDetailsForm: () => null }));

const EN = 'This carrier may not collect lira. Choose another carrier for this order.';
const AR = 'لا يمكن لهذا الناقل تحصيل الليرة. اختر ناقلاً آخر لهذا الطلب.';
const fields = { messageAr: AR, requiredAction: 'Choose another carrier, save, then send again.', requiredActionAr: 'اختر ناقلاً آخر، احفظ، ثم أعد الإرسال.' };

const show = (arabic: boolean, over: object = {}) => {
  document.documentElement.dir = arabic ? 'rtl' : 'ltr';
  document.documentElement.lang = arabic ? 'ar' : 'en';
  const order = { id: 'o1', companyId: 'c1', status: 'waiting_for_shipping_details', shippingMethod: 'carrier', shippingProviderCode: 'BABEL_EXPRESS', currency: 'SYP_NEW', codAmount: '3000', lines: [], carrierShipments: [], ...over } as unknown as OutboundOrder;
  return render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider><ShippingDetailsStageCard order={order} /></ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
};

describe('a refused send', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.documentElement.dir = 'ltr';
    document.documentElement.lang = 'en';
  });

  it.each([[true, AR, fields.requiredActionAr, EN], [false, EN, fields.requiredAction, AR]])('the box on the order (Arabic: %s)', (arabic, text, action, other) => {
    const { container } = show(arabic, { carrierShipments: [{ status: 'failed', lastErrorSafe: `${EN}\n[[se:${JSON.stringify(fields)}]]` }] });
    expect(container.textContent).toContain(text);
    expect(container.textContent).toContain(action);
    expect(container.textContent).not.toContain(other);
  });

  it('the message after "Send", and the window it is sent from, in Arabic', async () => {
    vi.spyOn(OutboundApi, 'saveShippingDetails').mockResolvedValue({} as never);
    vi.spyOn(OutboundApi, 'sendShippingDetails').mockRejectedValue(Object.assign(new Error(EN), { code: 'CARRIER_NOT_FOR_LIRA', fields }));
    show(true);
    const save = screen.queryByRole('button', { name: 'حفظ' });
    if (save) fireEvent.click(save);
    await waitFor(() => expect((screen.getByRole('button', { name: 'إرسال الشحنة' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'إرسال الشحنة' }));
    const window = within(await screen.findByRole('dialog'));
    expect(window.getByRole('button', { name: 'إلغاء' })).toBeTruthy();
    fireEvent.click(window.getByRole('button', { name: 'إرسال الشحنة' }));
    expect(await screen.findByText(AR)).toBeTruthy();
    expect(screen.queryByText(EN)).toBeNull();
  });
});
