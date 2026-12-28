// @vitest-environment jsdom
/** D-172 (task B2): the exchange rate on the settlement page, lira amounts with their currency, and the dollars of a super admin. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settlementsApi = vi.hoisted(() => ({ get: vi.fn(), eligible: vi.fn(), leftOut: vi.fn(), refresh: vi.fn(), issue: vi.fn(), settle: vi.fn(), setRate: vi.fn(), addItems: vi.fn() }));
const moneyApi = vi.hoisted(() => ({ rate: vi.fn() }));
const auth = vi.hoisted(() => ({ role: 'super_admin' }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../api/settlements', () => ({ SettlementsApi: settlementsApi }));
vi.mock('../../api/money', async (real) => ({ ...(await real<object>()), MoneyApi: moneyApi }));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role: auth.role } }) }));
vi.mock('../../components/ToastProvider', () => ({ useToast: () => toast }));

import { SettlementDetailPage } from './SettlementDetailPage';

const FEES = { codFee: '0.21', shipping: '2.50', packing: '1.00', subscription: '0.00' };

/** One lira order of 3,000 as the server answers it, at a rate. */
function lira(rate: object, over: { shipping?: string; packing?: string; net?: string; feesUsd?: object } = {}) {
  const { shipping = '350', packing = '140', net = '2480', feesUsd } = over;
  const row = {
    id: 'l1', lineType: 'oms_order', table: 'oms', description: 'Order OMS-1', occurredAt: null, codAmount: '3000', fulfillmentFee: packing, shippingFee: shipping, codFee: '30',
    subscriptionFee: '0', adjustment: '0', net: `-${net}`, reason: null, recipient: 'R', products: 'P', orderStatus: 'delivered', carrierCost: null, margin: null, flags: [],
  };
  const statement = {
    audience: 'admin',
    summary: { codCollected: '3000', charges: '520', adjustments: '0', net: `-${net}`, whoOwes: 'emdad_owes_client' },
    overview: { lineCount: 1, byTable: [{ key: 'oms', count: 1, net: `-${net}` }], net: `-${net}` },
    cod: { rows: [{ id: 'l1', description: 'Order OMS-1', codAmount: '3000', codFee: '30' }], total: '3000', codFeeTotal: '30' },
    fees: { fulfillment: packing, shipping, codFee: '30', subscription: '0', total: '520' },
    tables: [{ key: 'oms', columns: ['recipient', 'codAmount', 'fulfillmentFee', 'shippingFee', 'codFee', 'net'], rows: [row], net: `-${net}` }],
    reconciles: true,
  };
  return {
    id: 's1', companyId: 'c1', number: 'STL-2026-00001', status: 'draft', paymentReference: null, cancelReason: null, company: { id: 'c1', name: 'Acme' }, events: [],
    lines: [{ id: 'l1', lineType: 'oms_order', description: 'Order OMS-1', currency: 'SYP_NEW', net, removedAt: null, sourceChangedAt: null, ...(feesUsd ? { feesUsd } : {}) }],
    codTotal: null, chargesTotal: null, adjustmentsTotal: null, net: null, adminAmount: null, whoOwes: null, statement: null,
    parts: [{ currency: 'SYP_NEW', lines: 1, codTotal: '3000', chargesTotal: '520', adjustmentsTotal: '0', net, adminAmount: `-${net}`, whoOwes: 'emdad_owes_client', payment: null, statement, ...(feesUsd ? { feesUsd } : {}) }],
    rate: { newSypPerUsd: '140', from: 'global', fixedAt: null, moved: false, now: '140', ...rate },
  };
}
const moved = { moved: true, now: '150' };
const at150 = () => lira({ newSypPerUsd: '150', now: '150' }, { shipping: '380', packing: '150', net: '2440' });

function mount() {
  return render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/finance/settlements/s1']}>
          <Routes>
            <Route path="/finance/settlements/:id" element={<SettlementDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.role = 'super_admin';
  settlementsApi.eligible.mockResolvedValue([]);
  settlementsApi.leftOut.mockResolvedValue([]);
  moneyApi.rate.mockResolvedValue({ newSypPerUsd: '140', source: 'manual', sourceName: null, since: '2026-12-28T10:00:00Z', mode: 'manual', setBy: 'Rana' });
});
afterEach(cleanup);

describe('D-172 the exchange rate of a draft', () => {
  it('moved: the page checks the draft once by itself, shows the new amounts and says so', async () => {
    settlementsApi.get.mockResolvedValueOnce(lira(moved)).mockResolvedValue(at150());
    settlementsApi.refresh.mockResolvedValue(at150());
    mount();
    await waitFor(() => expect(screen.getByTestId('settlement-net')).toHaveTextContent('2,440 SYP'));
    expect(screen.getByTestId('settlement-rate')).toHaveTextContent('The exchange rate is now 150 SYP for one dollar. The SYP amounts were counted again.');
    expect(settlementsApi.refresh).toHaveBeenCalledTimes(1);
  });

  it('moved, and this person cannot edit: the old amounts stay, with a note; nothing is sent', async () => {
    auth.role = 'viewer';
    settlementsApi.get.mockResolvedValue(lira(moved));
    mount();
    expect(await screen.findByTestId('settlement-rate')).toHaveTextContent('The SYP amounts are at 140 SYP for one dollar. The exchange rate is now 150');
    expect(screen.getByTestId('settlement-net')).toHaveTextContent('2,480 SYP');
    expect(settlementsApi.refresh).not.toHaveBeenCalled();
  });

  it('the check fails: the old amounts stay and the note says at which rate they are; it does not try again and again', async () => {
    settlementsApi.get.mockResolvedValue(lira(moved));
    settlementsApi.refresh.mockRejectedValue(new Error('refused'));
    mount();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('settlement-rate')).toHaveTextContent('The SYP amounts are at 140 SYP for one dollar');
    expect(settlementsApi.refresh).toHaveBeenCalledTimes(1);
  });

  it('no rate any more: the last amounts stay, with a note', async () => {
    settlementsApi.get.mockResolvedValue(lira({ now: null }));
    mount();
    expect(await screen.findByTestId('settlement-rate')).toHaveTextContent('There is no exchange rate now. The SYP amounts keep the last one: 140 SYP for one dollar.');
    expect(settlementsApi.refresh).not.toHaveBeenCalled();
  });

  it('not moved: it only says the rate; dollars alone: nothing about a rate', async () => {
    settlementsApi.get.mockResolvedValue(lira({}));
    const first = mount();
    expect(await screen.findByTestId('settlement-rate')).toHaveTextContent('Exchange rate: 140 SYP for one dollar');
    first.unmount();
    const s = lira({});
    const [p] = s.parts;
    settlementsApi.get.mockResolvedValue({ ...s, ...p, lines: s.lines, parts: [{ ...p, currency: 'USD' }], rate: null });
    mount();
    await screen.findByTestId('settlement-net');
    expect(screen.queryByTestId('settlement-rate')).toBeNull();
    expect(screen.getByRole('button', { name: 'Export Excel' })).toBeEnabled();
    expect(screen.getByTestId('settlement-print-client-link')).toBeInTheDocument();
  });
});

describe('D-172 the amounts of the SYP block', () => {
  it('every amount says SYP; a super admin also reads the dollars under the fees', async () => {
    settlementsApi.get.mockResolvedValue(lira({}, { feesUsd: FEES }));
    mount();
    const row = await screen.findByTestId('statement-row');
    expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Order OMS-1', 'R', '3,000 SYP', '140 SYP$1.00', '350 SYP$2.50', '30 SYP$0.21', '-2,480 SYP', expect.any(String)]);
    expect(screen.getByTestId('statement-overview-net')).toHaveTextContent('-2,480 SYP');
  });

  it('everybody else reads no dollars', async () => {
    auth.role = 'wh_manager';
    settlementsApi.get.mockResolvedValue(lira({}));
    mount();
    expect(await screen.findByTestId('statement-row')).toHaveTextContent('350 SYP');
    expect(screen.getByTestId('settlement-statement').textContent).not.toContain('$');
  });

  it('what is not ready yet is not offered: typing amounts, the files that say dollars', async () => {
    settlementsApi.get.mockResolvedValue(lira({}));
    mount();
    expect(await screen.findByTestId('settlement-line-remove')).toBeInTheDocument();
    expect(screen.queryByTestId('settlement-line-edit-amounts')).toBeNull();
    expect(screen.getByRole('button', { name: 'Export Excel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Print client copy' })).toBeDisabled();
    expect(screen.getByTestId('settlement-print-link')).toHaveAttribute('href', '/finance/settlements/s1/print');
    expect(screen.getByText('Amount (USD)')).toBeInTheDocument();
  });

  it('items ready to settle: a lira order in lira, a dollar order as before', async () => {
    settlementsApi.get.mockResolvedValue(lira({}));
    const item = { sourceType: 'oms_order', lineType: 'oms_order', description: 'Order' };
    settlementsApi.eligible.mockResolvedValue([
      { ...item, sourceId: 'a', currency: 'SYP_NEW', codAmount: '3000', shippingFee: '350', fulfillmentFee: '140', codFee: '30' },
      { ...item, sourceId: 'b', currency: 'USD', codAmount: '45.5', shippingFee: '2.5', fulfillmentFee: '1', codFee: '0.46' },
    ]);
    mount();
    const rows = await screen.findAllByTestId('settlement-eligible-row');
    expect(within(rows[0]).getAllByRole('cell').slice(2).map((c) => c.textContent)).toEqual(['3,000 SYP', '140 SYP', '350 SYP', '30 SYP', '—']);
    expect(within(rows[1]).getAllByRole('cell').slice(2).map((c) => c.textContent)).toEqual(['45.50', '1.00', '2.50', '0.46', '—']);
  });
});

const RATE_CHANGED = Object.assign(new Error('The exchange rate or the amount changed, so nothing was issued. Check the new amount and press Issue again. / عربي'), { code: 'SETTLEMENT_RATE_CHANGED' });
const issuedAt140 = () => ({ ...lira({ fixedAt: '2026-12-28T10:00:00Z' }), status: 'issued' });
/** The same settlement in dollars alone, as the server answers it. */
function dollars(over: object = {}) {
  const s = lira({});
  const [p] = s.parts;
  return { ...s, ...p, lines: s.lines.map((l) => ({ ...l, currency: 'USD' })), parts: [{ ...p, currency: 'USD' }], rate: null, ...over };
}

describe('D-173 issuing with SYP orders', () => {
  const open = async () => {
    fireEvent.click(await screen.findByTestId('settlement-issue'));
    return screen.findByTestId('issue-window');
  };

  it('a window says the rate and the amount first, and sends exactly those', async () => {
    settlementsApi.get.mockResolvedValue(lira({}));
    settlementsApi.issue.mockResolvedValue(issuedAt140());
    mount();
    const window = await open();
    expect(window).toHaveTextContent('140 SYP for one dollar');
    expect(window).toHaveTextContent('Emdad owes the client 2,480 SYP');
    expect(window).toHaveTextContent('After this the amount no longer follows the exchange rate.');
    expect(settlementsApi.issue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('issue-confirm'));
    await waitFor(() => expect(screen.queryByTestId('issue-window')).toBeNull());
    expect(settlementsApi.issue).toHaveBeenCalledWith('s1', { expectedNetSyp: '2480', expectedRate: '140' });
  });

  it('the rate moved meanwhile: the window stays, says so, shows 2,440 and asks again', async () => {
    settlementsApi.get.mockResolvedValue(lira({}));
    settlementsApi.issue.mockRejectedValueOnce(RATE_CHANGED).mockResolvedValue({ ...at150(), status: 'issued' });
    settlementsApi.refresh.mockResolvedValue(at150());
    mount();
    const window = await open();
    fireEvent.click(screen.getByTestId('issue-confirm'));
    await waitFor(() => expect(window).toHaveTextContent('Emdad owes the client 2,440 SYP'));
    expect(window).toHaveTextContent('150 SYP for one dollar');
    expect(window).toHaveTextContent('nothing was issued. Check the new amount and press Issue again.');
    fireEvent.click(screen.getByTestId('issue-confirm'));
    await waitFor(() => expect(settlementsApi.issue).toHaveBeenLastCalledWith('s1', { expectedNetSyp: '2440', expectedRate: '150' }));
  });

  it('both currencies: both totals, one under the other, never added', async () => {
    const s = lira({});
    const usd = { ...s.parts[0], currency: 'USD', net: '78.60', adminAmount: '-78.60' };
    settlementsApi.get.mockResolvedValue({ ...s, parts: [...s.parts, usd] });
    mount();
    expect(within(await open()).getAllByTestId('issue-amount').map((e) => e.textContent)).toEqual(['Emdad owes the client 2,480 SYP', 'Emdad owes the client $78.60']);
  });

  it('refused for another reason: the window closes, the reason shows and the page is read again', async () => {
    settlementsApi.get.mockResolvedValue(lira({}));
    settlementsApi.issue.mockRejectedValue(new Error('1 line(s) need review'));
    mount();
    await open();
    const reads = settlementsApi.get.mock.calls.length;
    fireEvent.click(screen.getByTestId('issue-confirm'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('1 line(s) need review'));
    expect(screen.queryByTestId('issue-window')).toBeNull();
    await waitFor(() => expect(settlementsApi.get.mock.calls.length).toBeGreaterThan(reads));
  });

  it('dollars alone: issued at once, as before', async () => {
    settlementsApi.get.mockResolvedValue(dollars());
    settlementsApi.issue.mockResolvedValue(dollars({ status: 'issued' }));
    mount();
    fireEvent.click(await screen.findByTestId('settlement-issue'));
    await waitFor(() => expect(settlementsApi.issue).toHaveBeenCalledWith('s1'));
    expect(screen.queryByTestId('issue-window')).toBeNull();
  });
});

describe('D-173 after issuing', () => {
  it('the page says that the rate is fixed', async () => {
    settlementsApi.get.mockResolvedValue(issuedAt140());
    mount();
    expect(await screen.findByTestId('settlement-rate')).toHaveTextContent('Exchange rate: 140 SYP for one dollar, fixed when this settlement was issued');
  });

  it('paying is refused because an order changed: the page is read again, so the marked line shows by itself', async () => {
    const marked = issuedAt140();
    marked.lines[0] = { ...marked.lines[0], sourceChangedAt: '2026-12-28T11:00:00Z' } as never;
    settlementsApi.get.mockResolvedValueOnce(issuedAt140()).mockResolvedValue(marked);
    settlementsApi.settle.mockRejectedValue(new Error('1 line(s) need review'));
    mount();
    fireEvent.change(await screen.findByTestId('settlement-payment-reference'), { target: { value: 'BANK-1' } });
    expect(screen.queryByText('Apply source change')).toBeNull();
    fireEvent.click(screen.getByTestId('settlement-settle'));
    expect(await screen.findByText('Apply source change')).toBeInTheDocument();
  });

  it('both currencies: paying is not offered yet, with the reason', async () => {
    const s = issuedAt140();
    settlementsApi.get.mockResolvedValue({ ...s, parts: [...s.parts, { ...s.parts[0], currency: 'USD' }] });
    mount();
    fireEvent.change(await screen.findByTestId('settlement-payment-reference'), { target: { value: 'BANK-1' } });
    expect(screen.getByTestId('settlement-settle')).toBeDisabled();
    expect(screen.getByTestId('settlement-settle')).toHaveAttribute('title', 'Paying a settlement with both currencies is not ready yet.');
  });
});

/** The example draft on the global rate, and at a special rate of 130. */
const onGlobal = () => ({ ...lira({}), ownSypPerUsd: null, rateChoice: { special: null, global: '140' } });
const at130 = (over: object = {}) => ({
  ...lira({ newSypPerUsd: '130', now: '130', from: 'settlement' }, { shipping: '330', packing: '130', net: '2510' }),
  ownSypPerUsd: '130',
  rateChoice: { special: '130', global: '140' },
  ...over,
});
const noOrders = (over: object = {}) => ({ ...lira({}), lines: [], parts: [], rate: null, ownSypPerUsd: null, rateChoice: null, ...over });
const NO_RATE_ORDER = { sourceType: 'oms_order', sourceId: 'o1', code: 'no_rate', description: 'Order OMS-1', reason: { en: 'There is no exchange rate.', ar: '' } };

describe('D-174 a special rate for one settlement', () => {
  const box = () => screen.findByTestId('settlement-rate-box');
  const type = async (rate: string) => {
    fireEvent.click(within(await box()).getByRole('button', { name: 'Special rate for this settlement' }));
    fireEvent.change(screen.getByLabelText('SYP for one dollar'), { target: { value: rate } });
    fireEvent.click(within(await box()).getByRole('button', { name: 'Save' }));
  };

  it('the box says the global rate and its source; saving 130 shows the total before and after, and the mark', async () => {
    settlementsApi.get.mockResolvedValueOnce(onGlobal()).mockResolvedValue(at130());
    settlementsApi.setRate.mockResolvedValue(at130());
    mount();
    expect(within(await box()).getByRole('button', { name: 'Global rate: 140' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('Typed by hand')).toBeInTheDocument();
    expect(within(await box()).queryByText('Special rate')).toBeNull();
    await type('130');
    const result = await screen.findByTestId('settlement-rate-result');
    expect(result).toHaveTextContent('Before: Emdad owes the client 2,480 SYP');
    expect(result).toHaveTextContent('Now: Emdad owes the client 2,510 SYP');
    expect(settlementsApi.setRate).toHaveBeenCalledWith('s1', { newSypPerUsd: '130' });
    expect(within(await box()).getByText('Special rate')).toBeInTheDocument();
    expect(screen.getByTestId('settlement-rate')).toHaveTextContent('Exchange rate: 130 SYP for one dollar');
  });

  it.each(['13850', '19.99', '', 'abc'])('"%s" is refused beside the field and nothing is sent', async (typed) => {
    settlementsApi.get.mockResolvedValue(onGlobal());
    mount();
    await type(typed);
    expect(screen.getByText('Between 20 and 2,000 SYP for one dollar')).toHaveClass('text-danger-600');
    expect(settlementsApi.setRate).not.toHaveBeenCalled();
  });

  it('more than 25% away: asks once with both numbers, and saves after yes', async () => {
    settlementsApi.get.mockResolvedValue(onGlobal());
    settlementsApi.setRate
      .mockRejectedValueOnce(Object.assign(new Error('big'), { code: 'RATE_BIG_CHANGE', fields: { current: '140', next: '185' } }))
      .mockResolvedValue(at130());
    mount();
    await type('185');
    expect(await screen.findByText(/185 SYP for one dollar.*140.*more than 25%/)).toBeInTheDocument();
    expect(settlementsApi.setRate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, this is right' }));
    await waitFor(() => expect(settlementsApi.setRate).toHaveBeenLastCalledWith('s1', { newSypPerUsd: '185', confirmBigChange: true }));
  });

  it('back to the global rate', async () => {
    settlementsApi.get.mockResolvedValueOnce(at130()).mockResolvedValue(onGlobal());
    settlementsApi.setRate.mockResolvedValue(onGlobal());
    mount();
    fireEvent.click(within(await box()).getByRole('button', { name: 'Global rate: 140' }));
    expect(settlementsApi.setRate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the global rate' }));
    await waitFor(() => expect(settlementsApi.setRate).toHaveBeenCalledWith('s1', { newSypPerUsd: null }));
    expect(await screen.findByTestId('settlement-rate-result')).toHaveTextContent('Now: Emdad owes the client 2,480 SYP');
  });

  it.each(['wh_manager', 'finance'])('%s sees the rate and the mark, and no field', async (role) => {
    auth.role = role;
    settlementsApi.get.mockResolvedValue(at130());
    mount();
    expect(await box()).toHaveTextContent('130 SYP for one dollar');
    expect(within(await box()).getByText('Special rate')).toBeInTheDocument();
    expect(await box()).toHaveTextContent('Global rate: 140');
    expect(within(await box()).queryByRole('button')).toBeNull();
    expect(moneyApi.rate).not.toHaveBeenCalled();
  });

  it('issued: no box, the mark stays beside the rate', async () => {
    settlementsApi.get.mockResolvedValue(at130({ status: 'issued', rateChoice: null, rate: { newSypPerUsd: '130', from: 'settlement', fixedAt: '2026-12-28T10:00:00Z', moved: false, now: '130' } }));
    mount();
    expect(await screen.findByTestId('settlement-rate')).toHaveTextContent(/130 SYP for one dollar, fixed when this settlement was issued.*Special rate/);
    expect(screen.queryByTestId('settlement-rate-box')).toBeNull();
  });

  it('the Issue window has the mark, and the cancel field says what a new one starts with', async () => {
    settlementsApi.get.mockResolvedValue(at130());
    mount();
    expect(await screen.findByText('A new settlement starts with the global exchange rate.')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('settlement-issue'));
    expect(within(await screen.findByTestId('issue-window')).getByText('Special rate')).toBeInTheDocument();
  });

  it('on the global rate: no mark in the window, nothing beside the cancel field', async () => {
    settlementsApi.get.mockResolvedValue(onGlobal());
    mount();
    fireEvent.click(await screen.findByTestId('settlement-issue'));
    expect(within(await screen.findByTestId('issue-window')).queryByText('Special rate')).toBeNull();
    expect(screen.queryByText('A new settlement starts with the global exchange rate.')).toBeNull();
  });

  it('no global rate and orders left out for it: a super admin gets the box; at the special rate the orders are added', async () => {
    settlementsApi.get.mockResolvedValueOnce(noOrders()).mockResolvedValue(noOrders({ ownSypPerUsd: '130', rateChoice: { special: '130', global: null } }));
    settlementsApi.leftOut.mockResolvedValueOnce([NO_RATE_ORDER]).mockResolvedValue([]);
    settlementsApi.setRate.mockResolvedValue(noOrders({ ownSypPerUsd: '130', rateChoice: { special: '130', global: null } }));
    mount();
    expect(within(await box()).getByRole('button', { name: 'Global rate: none' })).toBeInTheDocument();
    const item = { sourceType: 'oms_order', lineType: 'oms_order', description: 'Order', currency: 'SYP_NEW' };
    settlementsApi.eligible.mockResolvedValue([
      { ...item, sourceId: 'o1' },
      { ...item, sourceId: 'o2', ruleSnapshot: { flags: ['fee_not_fixed'] } },
      { ...item, sourceId: 'o3', currency: 'USD' },
    ]);
    await type('130');
    settlementsApi.addItems.mockResolvedValue(at130());
    fireEvent.click(await screen.findByRole('button', { name: 'Add the SYP orders (1)' }));
    await waitFor(() => expect(settlementsApi.addItems).toHaveBeenCalledWith('s1', [{ sourceType: 'oms_order', sourceId: 'o1' }]));
  });

  it('a draft in dollars alone, or an order left out for another reason: no box', async () => {
    settlementsApi.get.mockResolvedValue(dollars({ ownSypPerUsd: null, rateChoice: null }));
    settlementsApi.leftOut.mockResolvedValue([{ ...NO_RATE_ORDER, code: 'fee_rule_missing' }]);
    mount();
    expect(await screen.findByTestId('settlement-left-out')).toBeInTheDocument();
    expect(screen.queryByTestId('settlement-rate-box')).toBeNull();
  });

  it('the history says who changed it, from what to what', async () => {
    const event = { reason: null, lineId: null, actorId: 'u1', actorName: 'Rana', createdAt: '2026-12-28T10:00:00Z', action: 'special_rate_changed' };
    settlementsApi.get.mockResolvedValue(
      at130({
        events: [
          { ...event, id: 'e1', details: { from: '140', to: '130', special: true } },
          { ...event, id: 'e2', details: { from: '130', to: '150', special: false } },
          { ...event, id: 'e3', details: { from: null, to: '130', special: true } },
        ],
      }),
    );
    mount();
    const history = await screen.findByTestId('settlement-history');
    expect(history).toHaveTextContent('Special exchange rate: from 140 to 130 · Rana');
    expect(history).toHaveTextContent('Back to the global exchange rate: from 130 to 150 · Rana');
    expect(history).toHaveTextContent('Special exchange rate: 130 · Rana');
  });
});
