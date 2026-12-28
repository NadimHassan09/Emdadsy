/** @vitest-environment jsdom */
/** New lira, task A1: the Carriers page has three buttons, and each one loads only its own data. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MoneyApi } from '../../api/money';
import { ShippingApi } from '../../api/shipping';
import { ToastProvider } from '../../components/ToastProvider';
import { ShippingCompaniesPage } from './ShippingCompaniesPage';

const auth = vi.hoisted(() => ({ role: 'super_admin' }));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', role: auth.role } }) }));

const RATE = { newSypPerUsd: '140', source: 'manual', sourceName: null, since: '2026-12-27T10:00:00Z', mode: 'manual', setBy: null };
const ORIGIN = { contactName: 'Store', phone: '0999', city: 'Damascus', district: null, street: 'Street 1', lat: null, lng: null };

function Browser() {
  const navigate = useNavigate();
  return (
    <>
      <output>{useLocation().search}</output>
      <button onClick={() => navigate(-1)}>browser back</button>
    </>
  );
}
function open(url: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <MemoryRouter initialEntries={[url]}>
          <Browser />
          <Routes>
            <Route path="/shipping/companies" element={<ShippingCompaniesPage />} />
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}
const tab = (name: string) => screen.getByRole('tab', { name });
const calls = () => ({
  providers: vi.mocked(ShippingApi.listProviders).mock.calls.length,
  origin: vi.mocked(ShippingApi.getOriginAddress).mock.calls.length,
  rate: vi.mocked(MoneyApi.rate).mock.calls.length,
});

beforeEach(() => {
  auth.role = 'super_admin';
  vi.spyOn(ShippingApi, 'listProviders').mockResolvedValue([]);
  vi.spyOn(ShippingApi, 'getOriginAddress').mockResolvedValue(ORIGIN as never);
  vi.spyOn(MoneyApi, 'rate').mockResolvedValue(RATE as never);
  vi.spyOn(MoneyApi, 'history').mockResolvedValue([]);
  vi.spyOn(MoneyApi, 'apiSettings').mockResolvedValue({ mode: 'manual', kind: 'central_bank' } as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('(A1) Carriers page: three buttons', () => {
  it('an old link opens Carrier APIs and asks for the carriers only', async () => {
    open('/shipping/companies');
    expect(tab('Carrier APIs')).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('No shipping providers configured.')).toBeInTheDocument();
    expect(calls()).toEqual({ providers: 1, origin: 0, rate: 0 });
  });

  it('Pickup address: the form, and nothing of the other two', async () => {
    open('/shipping/companies');
    fireEvent.click(tab('Pickup address'));
    expect(await screen.findByDisplayValue('Street 1')).toBeInTheDocument();
    expect(screen.getByText('?tab=pickup')).toBeInTheDocument();
    expect(screen.queryByText('No shipping providers configured.')).toBeNull();
    expect(calls().rate).toBe(0);
  });

  it('Exchange rate: opened again by its link (a reload), it asks for the rate only', async () => {
    open('/shipping/companies?tab=rate');
    expect(tab('Exchange rate')).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText(/^140 SYP for one dollar$/)).toBeInTheDocument();
    expect(calls()).toEqual({ providers: 0, origin: 0, rate: 1 });
  });

  it('"back" goes to the button before, and pressing the open button again adds no step', () => {
    open('/shipping/companies');
    fireEvent.click(tab('Pickup address'));
    fireEvent.click(tab('Exchange rate'));
    fireEvent.click(tab('Exchange rate'));
    fireEvent.click(screen.getByText('browser back'));
    expect(tab('Pickup address')).toHaveAttribute('aria-selected', 'true');
  });

  it('an unknown name in the link opens Carrier APIs', () => {
    open('/shipping/companies?tab=xyz');
    expect(tab('Carrier APIs')).toHaveAttribute('aria-selected', 'true');
  });

  it('a warehouse manager sees the same three, reads the address and the rate, and changes neither', async () => {
    auth.role = 'wh_manager';
    open('/shipping/companies?tab=pickup');
    expect(await screen.findByText('Only a super admin can change this address.')).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    fireEvent.click(tab('Exchange rate'));
    expect(await screen.findByText(/^140 SYP for one dollar$/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('other roles are sent away, and nothing is loaded', async () => {
    auth.role = 'viewer';
    open('/shipping/companies?tab=rate');
    expect(await screen.findByText('elsewhere')).toBeInTheDocument();
    expect(calls()).toEqual({ providers: 0, origin: 0, rate: 0 });
  });
});
