// @vitest-environment jsdom
/** Editable WhatsApp message: the button opens a modal; Send opens wa.me with the edited text. */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  appendWhatsAppLine,
  buildWhatsAppMessage,
  buildWhatsAppUrl,
  whatsAppInsertOptions,
  type WhatsAppOrderInput,
} from '../../lib/whatsapp-link';
import { WhatsAppButton } from './WhatsAppButton';

function order(over: Partial<WhatsAppOrderInput> = {}): WhatsAppOrderInput {
  return {
    recipientName: 'أحمد علي',
    recipientPhone: '0944123456',
    shippingPhoneCountry: 'SY',
    city: 'دمشق',
    district: 'المزة',
    addressLine1: 'فيلات غربية',
    addressLine2: null,
    destinationAddress: null,
    lines: [],
    orderNumber: 'OMS-100',
    status: 'ready_to_ship',
    trackingNumber: 'TRK-9',
    ...over,
  } as WhatsAppOrderInput;
}

let openSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  window.localStorage.removeItem('wms-ui-language');
  openSpy = vi.fn();
  vi.stubGlobal('open', openSpy);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const openModal = () => fireEvent.click(screen.getAllByRole('button')[0]);
const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;
const sentUrl = () => String(openSpy.mock.calls[0][0]);
const sentText = () => decodeURIComponent(sentUrl().split('?text=')[1]);

describe('buildWhatsAppUrl / helpers', () => {
  it('encodes Arabic, English, & # ? newline and emoji so they round-trip', () => {
    const text = 'مرحبا Tom & Jerry #1 ? 100%\nسطر ثان 😀 + "x"';
    const url = buildWhatsAppUrl('963944123456', text);
    expect(url.startsWith('https://wa.me/963944123456?text=')).toBe(true);
    const raw = url.split('?text=')[1];
    expect(raw).not.toMatch(/[ &#?+\n]/);
    expect(decodeURIComponent(raw)).toBe(text);
    expect(new URL(url).searchParams.get('text')).toBe(text);
  });

  it('insert options only list values the order has; append puts each on its own line', () => {
    const labels = whatsAppInsertOptions(order(), false).map((o) => o.label);
    expect(labels).toEqual(['Order number', 'Status', 'Tracking number', 'Recipient name']);
    expect(whatsAppInsertOptions(order({ trackingNumber: null, orderNumber: '' }), false).map((o) => o.key)).toEqual([
      'status',
      'recipient',
    ]);
    expect(whatsAppInsertOptions(order(), true).map((o) => o.label)).toContain('رقم التتبع');
    expect(appendWhatsAppLine('', 'a')).toBe('a');
    expect(appendWhatsAppLine('x', 'a')).toBe('x\na');
    expect(appendWhatsAppLine('x\n', 'a')).toBe('x\na');
  });
});

describe('WhatsApp button and modal', () => {
  it('opens a modal prefilled with the unchanged default message', () => {
    render(<WhatsAppButton order={order()} />);
    expect(screen.queryByRole('textbox')).toBeNull();
    openModal();
    expect(screen.getByText('WhatsApp message', { selector: 'h2, h3, [id], div, span' })).toBeTruthy();
    expect(box().value).toBe(buildWhatsAppMessage(order()));
    expect(box().getAttribute('dir')).toBe('auto');
  });

  it('Send opens the edited text in a new tab safely and closes the modal', () => {
    render(<WhatsAppButton order={order()} />);
    openModal();
    fireEvent.change(box(), { target: { value: 'Hi & bye #1? \nمرحبا 😀' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send via WhatsApp' }));
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy.mock.calls[0][1]).toBe('_blank');
    expect(openSpy.mock.calls[0][2]).toBe('noopener,noreferrer');
    expect(sentUrl().startsWith('https://wa.me/963944123456?text=')).toBe(true);
    expect(sentText()).toBe('Hi & bye #1? \nمرحبا 😀');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('sending without editing sends the default message', () => {
    render(<WhatsAppButton order={order()} />);
    openModal();
    fireEvent.click(screen.getByRole('button', { name: 'Send via WhatsApp' }));
    expect(sentText()).toBe(buildWhatsAppMessage(order()));
  });

  it('Send is disabled when the text is empty', () => {
    render(<WhatsAppButton order={order()} />);
    openModal();
    fireEvent.change(box(), { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'Send via WhatsApp' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Send via WhatsApp' }));
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('insert chips append the order values; Reset restores the default; Cancel sends nothing', () => {
    render(<WhatsAppButton order={order()} />);
    openModal();
    const def = box().value;
    fireEvent.click(screen.getByRole('button', { name: 'Order number' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tracking number' }));
    fireEvent.click(screen.getByRole('button', { name: 'Status' }));
    fireEvent.click(screen.getByRole('button', { name: 'Recipient name' }));
    const lines = box().value.split('\n');
    expect(box().value.startsWith(def)).toBe(true);
    expect(lines.slice(-4)).toEqual([
      'Order number: OMS-100',
      'Tracking number: TRK-9',
      'Status: Ready for Shipping',
      'Recipient name: أحمد علي',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(box().value).toBe(def);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(openSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
    openModal();
    expect(box().value).toBe(def);
  });

  it('shows Arabic labels in an Arabic interface', () => {
    window.localStorage.setItem('wms-ui-language', 'AR');
    render(<WhatsAppButton order={order()} />);
    openModal();
    expect(screen.getByRole('button', { name: 'إرسال عبر واتساب' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'رقم الطلب' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'استعادة الافتراضي' })).toBeTruthy();
  });

  it('a missing or invalid phone stays a grey, non-clickable icon', () => {
    render(<WhatsAppButton order={order({ recipientPhone: '' })} />);
    expect(screen.queryByRole('button')).toBeNull();
    const icon = screen.getByRole('img');
    expect(icon.getAttribute('title')).toMatch(/no phone/i);
    fireEvent.click(icon);
    expect(screen.queryByRole('textbox')).toBeNull();
    cleanup();
    render(<WhatsAppButton order={order({ recipientPhone: '0944' })} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('img').getAttribute('title')).toMatch(/not valid/i);
  });
});
