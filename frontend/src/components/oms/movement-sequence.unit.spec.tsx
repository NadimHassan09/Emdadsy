// @vitest-environment jsdom
/** Owner 2026-12-11 (memo item 1): the admin form greys out journey steps the server refuses. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AddMovementEntryModal } from './AddMovementEntryModal';

afterEach(() => cleanup());

const LABELS = [
  { key: 'left_main_warehouse', ar: 'خرجت من المستودع', en: 'Left the main warehouse', available: false, blockedReason: 'out_of_order' as const },
  { key: 'arrived_delivery_city', ar: 'وصلت إلى مدينة التسليم', en: 'Arrived at the delivery city', available: false, blockedReason: 'already_used' as const },
  { key: 'contacted_no_answer', ar: 'لم يتم الرد', en: 'Contacted the customer, no answer', available: true },
];

describe('Owner 2026-12-11 movement order in the admin form', () => {
  it('refused steps are disabled with their reason; allowed and custom stay selectable', () => {
    const onConfirm = vi.fn();
    render(<AddMovementEntryModal open labels={LABELS} onConfirm={onConfirm} onClose={() => undefined} isArabic={false} />);
    const options = Array.from(screen.getByTestId('add-movement-entry-label').querySelectorAll('option'));
    const byValue = Object.fromEntries(options.map((o) => [o.value, o]));
    expect(byValue.left_main_warehouse.disabled).toBe(true);
    expect(byValue.left_main_warehouse.textContent).toContain('comes before a step already recorded');
    expect(byValue.arrived_delivery_city.disabled).toBe(true);
    expect(byValue.arrived_delivery_city.textContent).toContain('already added');
    expect(byValue.contacted_no_answer.disabled).toBe(false);
    expect(byValue.__custom__.disabled).toBe(false);
    expect(screen.getByTestId('add-movement-entry-order-hint')).toBeTruthy();

    fireEvent.change(screen.getByTestId('add-movement-entry-label'), { target: { value: 'contacted_no_answer' } });
    fireEvent.click(screen.getByTestId('add-movement-entry-confirm'));
    expect(onConfirm).toHaveBeenCalledWith('contacted_no_answer', '');
  });

  it('labels from an older server (no availability) are all selectable and show no hint', () => {
    render(
      <AddMovementEntryModal
        open
        labels={[{ key: 'delivery_postponed', ar: 'تأجيل', en: 'Delivery postponed' }]}
        onConfirm={() => undefined}
        onClose={() => undefined}
        isArabic
      />,
    );
    const opt = screen.getByTestId('add-movement-entry-label').querySelector('option[value="delivery_postponed"]') as HTMLOptionElement;
    expect(opt.disabled).toBe(false);
    expect(screen.queryByTestId('add-movement-entry-order-hint')).toBeNull();
  });
});
