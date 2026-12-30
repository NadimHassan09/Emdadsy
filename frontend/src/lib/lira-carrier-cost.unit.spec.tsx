// @vitest-environment jsdom
/** D-183 (B13): the carrier cost and the profit in dollars, on the order page and on a settlement. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi } from '../api/oms';
import type { SettlementDetail } from '../api/settlements';
import { ToastProvider } from '../components/ToastProvider';
import { SettlementStatementView } from '../components/finance/SettlementStatementView';
import { SettlementTotals } from '../components/finance/SettlementTotals';
import { OmsCarrierCostModal } from '../components/oms/OmsCarrierCostModal';
import { carrierCostLine, marginLine } from './shipping-fee-rates';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const cost = { usd: '2.00', source: 'carrier' as const, originalAmount: '280.00', originalCurrency: 'SYP_NEW', fxRate: '140', fxRateDate: null, missing: null, estimated: true };
const profit = { margin: '0.50', loss: false };

describe('the carrier cost of an order', () => {
  it('at today\'s rate it is an estimate; at the rate of the settlement it is not', () => {
    expect(carrierCostLine(cost, 'en')).toBe('280.00 SYP · carrier (estimate: $2.00 at 140 per USD)');
    expect(carrierCostLine(cost, 'ar')).toBe('\u2066280.00 SYP\u2069 · الناقل (تقديري: $2.00 بسعر 140 للدولار)');
    expect(carrierCostLine({ ...cost, estimated: false }, 'en')).toBe('280.00 SYP · carrier ($2.00 at 140 per USD)');
    expect([marginLine(profit, cost, 'en'), marginLine(profit, { ...cost, estimated: false }, 'en')]).toEqual(['$0.50 · estimate', '$0.50']);
  });

  it('8: no rate: the profit is not known yet, and nobody is told to type one', () => {
    const none = { ...cost, usd: null, fxRate: null, missing: 'no_rate' as const, estimated: false };
    expect(carrierCostLine(none, 'en')).toBe('280.00 SYP · carrier');
    expect(marginLine({ margin: null, loss: false }, none, 'en')).toBe('Not known yet: there is no exchange rate');
    expect(marginLine({ margin: null, loss: false }, { ...none, missing: 'no_cost' }, 'en')).toBe('No carrier cost yet');
  });

  it('the window offers SYP and USD and asks for no rate', async () => {
    const save = vi.spyOn(OmsApi, 'adjustCarrierCost').mockResolvedValue({} as never);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider><OmsCarrierCostModal open onClose={() => {}} orderId="o1" current={{ ...cost, usd: null, missing: 'no_rate' }} /></ToastProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByText(/per 1 USD|Rate date|SYP rate/i)).toBeNull();
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '490' } });
    const currency = screen.getByLabelText('Currency') as HTMLSelectElement;
    expect([...currency.options].map((o) => o.value).sort()).toEqual(['SYP', 'USD']);
    // The carrier of this order asks lira.
    expect(currency.value).toBe('SYP');
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'invoice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('o1', { amount: 490, currency: 'SYP', reason: 'invoice' }));
  });
});

describe('a settlement', () => {
  const row = { id: 'l1', lineType: 'oms_order', table: 'oms', description: 'Order 1', occurredAt: null, codAmount: '3000', fulfillmentFee: '140', shippingFee: '350', codFee: '30', subscriptionFee: '0', adjustment: '0', net: '2480', reason: null, carrierCost: '3.50', margin: '-1.00', flags: ['negative_margin'] };
  const statement = {
    audience: 'admin', summary: { codCollected: '3000', charges: '520', adjustments: '0', net: '-2480', whoOwes: 'emdad_owes_client' },
    overview: { lineCount: 1, byTable: [], net: '-2480' }, cod: { rows: [], total: '3000', codFeeTotal: '30' },
    fees: { fulfillment: '140', shipping: '350', codFee: '30', subscription: '0', total: '520' },
    tables: [{ key: 'oms', columns: ['shippingFee', 'net', 'carrierCost', 'margin'], rows: [row], net: '-2480' }], reconciles: true,
  } as never;

  it('2: cost and margin of a SYP order are in dollars, with the loss warning', () => {
    render(<SettlementStatementView statement={statement} currency="SYP_NEW" isArabic={false} />);
    const r = screen.getAllByTestId('statement-row-flagged')[0];
    expect(r).toHaveTextContent('Negative margin');
    expect(r).toHaveTextContent('$3.50');
    expect(r).toHaveTextContent('-$1.00');
  });

  const part = (currency: string, net: string) => ({ currency, lines: 1, codTotal: net, chargesTotal: '0', adjustmentsTotal: '0', net, adminAmount: `-${net}`, whoOwes: 'emdad_owes_client', payment: null, statement });
  const detail = (over: object) => ({ id: 's1', net: null, statement: null, parts: [part('SYP_NEW', '2480'), part('USD', '40.00')], ...over }) as unknown as SettlementDetail;
  const show = (over: object, isArabic = false) => render(<SettlementTotals settlement={detail(over)} isArabic={isArabic} statement={() => null} />);

  it('10: one profit for both currencies, and how many orders are not in it', () => {
    show({ profit: { feeUsd: '5.00', costUsd: '3.30', profitUsd: '1.70', ordersWithoutCost: 1 } });
    const box = within(screen.getByTestId('settlement-profit'));
    expect(['$5.00', '$3.30', '$1.70'].map((v) => box.getByText(v).textContent)).toEqual(['$5.00', '$3.30', '$1.70']);
    expect(box.getByText(/1 order\(s\) have no carrier cost yet and are not counted/)).toBeInTheDocument();
  });

  it('a loss is marked, all costs known says nothing more; Arabic', () => {
    show({ profit: { feeUsd: '2.50', costUsd: '3.50', profitUsd: '-1.00', ordersWithoutCost: 0 } }, true);
    const box = screen.getByTestId('settlement-profit');
    expect(box).toHaveTextContent('-$1.00 · خسارة');
    expect(box).toHaveTextContent('ربح الشحن');
    expect(box).not.toHaveTextContent('غير محسوب');
  });

  it('other staff, and dollars alone: no profit box', () => {
    show({ profit: null });
    expect(screen.queryByTestId('settlement-profit')).toBeNull();
  });
});
