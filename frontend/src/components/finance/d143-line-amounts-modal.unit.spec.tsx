// @vitest-environment jsdom
/**
 * D-143 (owner 2026-12-17): "edit any money" on a settlement line. Each editable row has a visible
 * "Edit amounts" button that opens a modal with every amount the line type has and a required reason
 * inside the modal; a missing reason is said inline, not only in a tooltip. Flagged rows stay readable
 * in dark mode.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SettlementLine } from '../../api/settlements';
import { LINE_AMOUNT_FIELDS, LineAmountsModal } from './LineAmountsModal';

afterEach(cleanup);

const src = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8');

function line(over: Partial<SettlementLine> = {}): SettlementLine {
  return {
    id: 'l1', lineType: 'oms_order', sourceType: 'oms_order', sourceId: 'o1', description: 'Order OMS-1', occurredAt: null,
    codAmount: '10.00', fulfillmentFee: '1.00', shippingFee: '3.00', codFee: '1.00', subscriptionFee: '0.00', adjustment: '0.00',
    carrierCost: '2.00', margin: '1.00', net: '5.00', reason: null, correctsLineId: null, shippingFeeEdited: false,
    sourceChangedAt: null, sourceChange: null, removedAt: null, removeReason: null, codRecordId: 'cod-1',
    ...over,
  };
}

const fieldsShown = () => screen.queryAllByTestId(/^line-amount-/).map((el) => el.getAttribute('data-testid'));

describe('D-143 the fields each line type shows', () => {
  it('D-143 the field lists per line type', () => {
    expect(LINE_AMOUNT_FIELDS(line())).toEqual(['codAmount', 'codFee', 'fulfillmentFee', 'shippingFee', 'carrierCost']);
    expect(LINE_AMOUNT_FIELDS(line({ codRecordId: null }))).toEqual(['codFee', 'fulfillmentFee', 'shippingFee', 'carrierCost']);
    expect(LINE_AMOUNT_FIELDS(line({ lineType: 'outbound_order' }))).toEqual(['fulfillmentFee', 'shippingFee', 'carrierCost']);
    expect(LINE_AMOUNT_FIELDS(line({ lineType: 'inbound_order' }))).toEqual(['fulfillmentFee']);
    expect(LINE_AMOUNT_FIELDS(line({ lineType: 'subscription_cycle' }))).toEqual(['subscriptionFee']);
    expect(LINE_AMOUNT_FIELDS(line({ lineType: 'custom' }))).toEqual(['adjustment']);
    expect(LINE_AMOUNT_FIELDS(line({ lineType: 'correction', codRecordId: null }))).toEqual(['adjustment']);
  });

  it('D-170 the COD of a later delivery: its COD and COD fee, nothing else', () => {
    expect(LINE_AMOUNT_FIELDS(line({ lineType: 'correction', codRecordId: 'cod-1' }))).toEqual(['codAmount', 'codFee']);
  });

  it('D-143 an OMS order line shows COD, COD fee, fulfillment, shipping and carrier cost, prefilled', () => {
    render(<LineAmountsModal line={line()} isArabic={false} pending={false} onClose={() => undefined} onSave={vi.fn()} />);
    expect(fieldsShown()).toEqual([
      'line-amount-codAmount',
      'line-amount-codFee',
      'line-amount-fulfillmentFee',
      'line-amount-shippingFee',
      'line-amount-carrierCost',
    ]);
    expect(screen.getByTestId('line-amount-codAmount')).toHaveValue('10.00');
    expect(screen.getByTestId('line-amount-carrierCost')).toHaveValue('2.00');
    expect(screen.getByText(/internal: never shown to the client/i)).toBeInTheDocument();
  });

  it('D-143 inbound shows only fulfillment; subscription only the subscription fee; custom only the amount', () => {
    const { unmount } = render(<LineAmountsModal line={line({ lineType: 'inbound_order', codRecordId: null })} isArabic={false} pending={false} onClose={() => undefined} onSave={vi.fn()} />);
    expect(fieldsShown()).toEqual(['line-amount-fulfillmentFee']);
    unmount();
    const sub = render(<LineAmountsModal line={line({ lineType: 'subscription_cycle', codRecordId: null })} isArabic={false} pending={false} onClose={() => undefined} onSave={vi.fn()} />);
    expect(fieldsShown()).toEqual(['line-amount-subscriptionFee']);
    sub.unmount();
    render(<LineAmountsModal line={line({ lineType: 'custom', codRecordId: null, adjustment: '5.00' })} isArabic={false} pending={false} onClose={() => undefined} onSave={vi.fn()} />);
    expect(fieldsShown()).toEqual(['line-amount-adjustment']);
  });
});

describe('D-143 the reason and saving', () => {
  it('D-143 a missing reason is shown inline in the modal, and Save sends nothing', () => {
    const onSave = vi.fn();
    render(<LineAmountsModal line={line()} isArabic={false} pending={false} onClose={() => undefined} onSave={onSave} />);
    fireEvent.change(screen.getByTestId('line-amount-fulfillmentFee'), { target: { value: '2.00' } });
    fireEvent.click(screen.getByTestId('line-amounts-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('line-amounts-reason-error')).toHaveTextContent('Give a reason of at least 3 characters.');
    expect(screen.getByTestId('line-amounts-reason')).toHaveAttribute('aria-invalid', 'true');
  });

  it('D-143 a bad amount is shown inline next to its field', () => {
    const onSave = vi.fn();
    render(<LineAmountsModal line={line()} isArabic={false} pending={false} onClose={() => undefined} onSave={onSave} />);
    fireEvent.change(screen.getByTestId('line-amount-shippingFee'), { target: { value: '-1' } });
    fireEvent.change(screen.getByTestId('line-amounts-reason'), { target: { value: 'remote area' } });
    fireEvent.click(screen.getByTestId('line-amounts-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('line-amount-shippingFee-error')).toBeInTheDocument();
  });

  it('D-143 nothing changed is said inline', () => {
    const onSave = vi.fn();
    render(<LineAmountsModal line={line()} isArabic={false} pending={false} onClose={() => undefined} onSave={onSave} />);
    fireEvent.change(screen.getByTestId('line-amounts-reason'), { target: { value: 'no change' } });
    fireEvent.click(screen.getByTestId('line-amounts-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('line-amounts-error')).toHaveTextContent(/Nothing changed/);
  });

  it('D-143 Save sends only the changed amounts with the reason', async () => {
    const onSave = vi.fn(async () => undefined);
    render(<LineAmountsModal line={line()} isArabic={false} pending={false} onClose={() => undefined} onSave={onSave} />);
    fireEvent.change(screen.getByTestId('line-amount-codAmount'), { target: { value: '0' } });
    fireEvent.change(screen.getByTestId('line-amount-carrierCost'), { target: { value: '2.5' } });
    fireEvent.change(screen.getByTestId('line-amounts-reason'), { target: { value: '  broken product ' } });
    fireEvent.click(screen.getByTestId('line-amounts-save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ codAmount: '0', carrierCost: '2.5', reason: 'broken product' }));
  });

  it('D-143 a custom adjustment of 0 is refused inline', () => {
    const onSave = vi.fn();
    render(<LineAmountsModal line={line({ lineType: 'custom', codRecordId: null, adjustment: '5.00' })} isArabic={false} pending={false} onClose={() => undefined} onSave={onSave} />);
    fireEvent.change(screen.getByTestId('line-amount-adjustment'), { target: { value: '0' } });
    fireEvent.change(screen.getByTestId('line-amounts-reason'), { target: { value: 'typo fix' } });
    fireEvent.click(screen.getByTestId('line-amounts-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('line-amount-adjustment-error')).toHaveTextContent(/cannot be 0/);
  });
});

describe('D-143 the settlement page', () => {
  it('D-143 every editable row has a visible "Edit amounts" button that opens the modal (no ghost button, no far-away card)', () => {
    const page = src('pages/finance/SettlementDetailPage.tsx');
    expect(page).toContain('data-testid="settlement-line-edit-amounts"');
    expect(page).toContain('<LineAmountsModal');
    expect(page).toContain('SettlementsApi.editAmounts');
    expect(page).not.toContain('variant="ghost"');
  });

  it('D-143 the API calls PATCH …/lines/:lineId/amounts', async () => {
    vi.resetModules();
    vi.doMock('../../api/client', () => ({ api: { patch: vi.fn(async (_u: string, body: unknown) => ({ data: { body } })) } }));
    const { SettlementsApi } = await import('../../api/settlements');
    const { api } = await import('../../api/client');
    await SettlementsApi.editAmounts('s1', 'l1', { fulfillmentFee: '2', reason: 'agreed' });
    expect(api.patch).toHaveBeenLastCalledWith('/finance/settlements/s1/lines/l1/amounts', { fulfillmentFee: '2', reason: 'agreed' });
    vi.doUnmock('../../api/client');
  });

  it('D-143 flagged rows and the "fee not fixed" row are readable in dark mode', () => {
    const view = src('components/finance/SettlementStatementView.tsx');
    expect(view).toMatch(/bg-amber-50 dark:bg-amber-\d{3}\/\d+/);
    expect(view).toMatch(/text-amber-800 dark:text-amber-\d{3}/);
    expect(view).toMatch(/bg-amber-100[^"]*dark:bg-amber-\d{3}/);
    const page = src('pages/finance/SettlementDetailPage.tsx');
    expect(page).toMatch(/bg-amber-50 dark:bg-amber-\d{3}\/\d+/);
  });
});
