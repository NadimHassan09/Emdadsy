// @vitest-environment jsdom
/** D-182 (B12): the staff pages when the server sent a SYP order or a plan without its dollars. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BillingApi } from '../api/billing';
import { EligibilityApi, FinanceApi, MissingValuesApi } from '../api/finance';


import { ToastProvider } from '../components/ToastProvider';
import { PlanFields } from '../components/billing/PlanFields';
import { BillingPlanDetailPage } from '../pages/billing/BillingPlanDetailPage';
import { BillingPlanEditPage } from '../pages/billing/BillingPlanEditPage';
import { EligibleItemsPage } from '../pages/finance/EligibleItemsPage';
import { NeedsAttentionPage } from '../pages/finance/NeedsAttentionPage';
import { CarrierCostsPage } from '../pages/finance/CarrierCostsPage';
import { emptyPlanForm } from './billing-plan-form';
import { orderCodText, shippingFeeText } from './order-money-cell';

const auth = vi.hoisted(() => ({ role: 'wh_manager' }));
vi.mock('../api/companies', () => ({ CompaniesApi: { list: async () => [{ id: 'c1', name: 'Shop' }] } }));
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: auth.role, tenantCompanyId: null } }) }));

const show = (path: string, at: string, page: React.ReactNode) =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><Routes><Route path={path} element={page} /><Route path="*" element={null} /></Routes></ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );

beforeEach(() => { auth.role = 'wh_manager'; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the shipping fee of an order as staff read it', () => {
  const lira = { currency: 'SYP_NEW', shippingFeeLira: '300', shippingFeeState: 'estimate' as const };
  it.each([
    ['super admin, before the settlement', { ...lira, shippingFee: '2.5' }, '$2.50 · 300 SYP, estimate', '$2.50 · \u2066300 SYP\u2069، تقديري'],
    ['other staff, before the settlement', { ...lira, shippingFee: null }, '300 SYP, estimate', '\u2066300 SYP\u2069، تقديري'],
    ['super admin, after issuing', { ...lira, shippingFee: '2.5', shippingFeeLira: '350', shippingFeeState: 'final' as const }, '$2.50 · 350 SYP', '$2.50 · \u2066350 SYP\u2069'],
    ['other staff, after issuing', { ...lira, shippingFee: null, shippingFeeLira: '350', shippingFeeState: 'final' as const }, '350 SYP', '\u2066350 SYP\u2069'],
    ['no rate on the day it was made', { ...lira, shippingFee: null, shippingFeeLira: null, shippingFeeState: 'at_settlement' as const }, 'Calculated at the settlement', 'يُحسب عند التسوية'],
    ['cancelled', { ...lira, shippingFee: null, shippingFeeLira: null, shippingFeeState: null }, '—', '—'],
    ['a dollar order: as today', { currency: 'USD', shippingFee: '2.5' }, '2.5 USD', '2.5 USD'],
    ['a dollar order without a fee', { currency: 'USD', shippingFee: null }, '—', '—'],
  ])('%s', (_name, order, en, ar) => {
    expect([shippingFeeText(order, false), shippingFeeText(order, true)]).toEqual([en, ar]);
  });

  it('the COD in the list of orders has the currency of its order', () => {
    expect(orderCodText({ codAmount: '3000', currency: 'SYP_NEW' }, false)).toBe('3,000 SYP');
    expect(orderCodText({ codAmount: '45', currency: 'USD' }, false)).toBe('45.00 USD');
    expect(orderCodText({ codAmount: '45' }, false)).toBe('45.00 USD');
    expect(orderCodText({ codAmount: null, currency: 'SYP_NEW' }, false)).toBe('—');
  });
});

const zero = { baseWeightKg: '5', baseUnits: 3, basePrice: null, weightStepKg: '5', weightStepPrice: null, unitStep: 3, unitStepPrice: null };
const plan = { id: 'p1', companyId: 'c1', active: true, autoRenew: true, cycleLengthDays: 30, fixedSubscriptionFee: null, codFeePercent: '1', reservedVolume: '0', reservedWeight: '0', hasRules: true, rules: { inbound: zero, outbound: zero, oms: zero } };
const detail = { company: { id: 'c1', name: 'Shop', status: 'active' }, plan, currentCycle: null, cycles: [], invoices: [] };

describe('a plan without its prices', () => {
  it('the plan page says who can see them, and never 0', async () => {
    vi.spyOn(BillingApi, 'getPlanDetailByClient').mockResolvedValue(detail as never);
    vi.spyOn(BillingApi, 'getCapacitySummary').mockResolvedValue({} as never);
    vi.spyOn(BillingApi, 'getCompanyStorage').mockResolvedValue({} as never);
    show('/billing/plans/:clientId', '/billing/plans/c1', <BillingPlanDetailPage />);
    expect((await screen.findAllByText('Super admin only')).length).toBe(4);
    expect(document.body.textContent).not.toMatch(/0\.00|\$/);
  });

  it('the edit page has no price field, and saving leaves the prices out of the request', async () => {
    vi.spyOn(BillingApi, 'getPlanDetailByClient').mockResolvedValue(detail as never);
    const update = vi.spyOn(BillingApi, 'updatePlan').mockResolvedValue(plan as never);
    show('/billing/plans/:clientId/edit', '/billing/plans/c1/edit', <BillingPlanEditPage />);
    const days = await screen.findByLabelText(/Cycle length/);
    await waitFor(() => expect(days).toHaveValue('30'));
    expect(screen.queryByLabelText(/USD/)).toBeNull();
    expect(screen.getByTestId('plan-prices-hidden')).toBeInTheDocument();
    fireEvent.change(days, { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Change plan and request settlement' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('p1', { cycleLengthDays: 45, codFeePercent: 1, autoRenew: true }));
  });

  it('the form with prices is as before', () => {
    render(<PlanFields value={emptyPlanForm()} errors={{}} onChange={() => undefined} />);
    expect(screen.getByLabelText(/Subscription per cycle/)).toBeInTheDocument();
    expect(screen.queryByTestId('plan-prices-hidden')).toBeNull();
  });
});

describe('carrier costs', () => {
  const row = { id: 's1', outboundOrderId: 'o1', omsOrderNumber: 'OMS-1', providerCode: 'X', providerName: 'X', externalAwb: '1', trackingNumber: null, status: 'created', currency: 'USD', shippingCostSource: null, shippingCostEventAt: null, costPaidAt: null, costPaidReference: null, recentCostChanges: [], createdAt: '2026-12-15T00:00:00Z', shippingCost: null };
  const open = (over: object = {}) => {
    vi.spyOn(FinanceApi, 'listCarrierCosts').mockResolvedValue({ items: [{ ...row, ...over }], total: 1, page: 1, limit: 25, totalPages: 1, providers: [], counts: { paid: 0, unpaid: 1 } } as never);
    show('*', '/finance/carrier-costs', <CarrierCostsPage />);
  };
  it('a SYP order: the cost is for a super admin, not "pending"', async () => {
    open({ shippingCostHidden: true });
    expect((await screen.findAllByText('Super admin only')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Pending quote')).toBeNull();
  });
  it('no cost yet: pending, as before', async () => {
    open();
    expect((await screen.findAllByText('Pending quote')).length).toBeGreaterThan(0);
  });
});

describe('the two finance lists', () => {
  it('"Needs attention": a price of a SYP order says who corrects it, and a corrected one has no empty "Corrected:"', async () => {
    const mv = { companyId: 'c1', company: { id: 'c1', name: 'Shop' }, entityType: 'oms_order', entityId: 'o1', field: 'shipping_fee', reason: null, defaultValue: null, correctedValue: null, correctable: false, dollarsHidden: true, createdAt: '2026-12-28T00:00:00Z' };
    vi.spyOn(MissingValuesApi, 'missingValueFields').mockResolvedValue([]);
    vi.spyOn(MissingValuesApi, 'missingValues').mockResolvedValue({
      items: [{ ...mv, id: 'a', entityLabel: 'OMS-1', status: 'open' }, { ...mv, id: 'b', entityLabel: 'OMS-2', status: 'resolved' }], total: 2, limit: 50, offset: 0, counts: { all: 2, open: 1, resolved: 1 },
    } as never);
    show('*', '/finance/needs-attention', <NeedsAttentionPage />);
    expect(await screen.findByText('Only a super admin can correct this price')).toBeInTheDocument();
    expect(screen.queryByText('Not correctable yet')).toBeNull();
    expect(screen.getByText('Corrected')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Corrected:/);
  });

  it('"Eligible items": a SYP order has its fee in SYP, and nothing says "null"', async () => {
    const item = { kind: 'oms', sourceId: 'o1', orderNumber: 'OMS-1', companyId: 'c1', currency: 'SYP_NEW', basis: 'delivered_cod_available', eligibleAt: null, leftWarehouseAt: null, status: 'delivered', paymentMethod: 'COD', shippingFee: null, shippingFeeLira: '300', shippingFeeState: 'estimate', cod: { codRecordId: 'k', currentAmount: '3000', currency: 'SYP_NEW', availableAt: null }, price: { fulfillmentFee: null, codFeePercent: '1.00' }, flags: [] };
    vi.spyOn(EligibilityApi, 'preview').mockResolvedValue({ companyId: 'c1', items: [item], excluded: [], totals: { count: 1, byKind: { inbound: 0, outbound: 0, oms: 1 }, fulfillmentFees: '0.00', shippingFees: '0.00', cod: null, codByCurrency: [{ currency: 'SYP_NEW', amount: '3000' }], withoutPrice: 0 } } as never);
    show('*', '/finance/eligible-items', <EligibleItemsPage />);
    const client = screen.getByRole('combobox', { name: 'Client' });
    fireEvent.click(client);
    fireEvent.change(client, { target: { value: 'sho' } });
    await screen.findByRole('option', { name: 'Shop' });
    fireEvent.keyDown(client, { key: 'Enter' });
    expect(await screen.findByText('300 SYP, estimate')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/null/);
  });
});
