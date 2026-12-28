// @vitest-environment jsdom
/** D-168 (task A11): saving shipping details can never change a lira COD. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { OutboundOrder } from '../../api/outbound';
import { ShippingApi } from '../../api/shipping';
import { buildCarrierShippingFormFromOrder, carrierFormToSavePayload } from './carrier-shipping-form';
import { setManagedFxSnapshot } from '../../lib/shipping-compare';
import { ToastProvider } from '../ToastProvider';
import { BulkShippingProcessingModal } from './BulkShippingProcessingModal';
import { CarrierShippingDetailsForm } from './CarrierShippingDetailsForm';
import { ShippingCarrierCards } from './ShippingCarrierCards';

const signedIn = vi.hoisted(() => ({ role: 'super_admin' }));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: signedIn.role } }) }));

const order = (currency: string | null, over: object = {}) =>
  ({ id: 'o1', currency, codAmount: '3000', lines: [], shippingProviderCode: 'BABEL_EXPRESS', ...over }) as unknown as OutboundOrder;
const save = (o: OutboundOrder) => carrierFormToSavePayload(buildCarrierShippingFormFromOrder(o));

describe('the saved shipping details', () => {
  it('a lira order: works in SYP and sends no collection currency', () => {
    expect(buildCarrierShippingFormFromOrder(order('SYP_NEW')).currency).toBe('SYP');
    expect(save(order('SYP_NEW'))).not.toHaveProperty('codCollectionCurrency');
    expect(save(order(null, { omsOrder: { currency: 'SYP_NEW' } }))).not.toHaveProperty('codCollectionCurrency');
  });
  it('a lira order given to a carrier that collects one currency is not turned into it', () => {
    expect(save(order('SYP_NEW', { shippingProviderCode: 'FATIH_CARGO' }))).not.toHaveProperty('codCollectionCurrency');
  });
  it('a row from before with the code SYP is not converted either', () => {
    expect(save(order('SYP'))).not.toHaveProperty('codCollectionCurrency');
  });
  it('a dollar order sends its choice as today', () => {
    expect(save(order('USD')).codCollectionCurrency).toBe('USD');
    expect(carrierFormToSavePayload({ ...buildCarrierShippingFormFromOrder(order('USD')), collectionCurrency: 'SYP' }).codCollectionCurrency).toBe('SYP');
  });
});

describe('the shipping form', () => {
  beforeEach(() => {
    vi.spyOn(ShippingApi, 'listProviders').mockResolvedValue([]);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  const show = (currency: string, codAmount: number | null, isArabic = false) => {
    document.documentElement.lang = isArabic ? 'ar' : 'en';
    document.documentElement.dir = isArabic ? 'rtl' : 'ltr';
    return render(
      <QueryClientProvider client={new QueryClient()}>
        <CarrierShippingDetailsForm value={buildCarrierShippingFormFromOrder(order(currency))} onChange={() => undefined} codAmount={codAmount} hideCarrierSelect isArabic={isArabic} />
      </QueryClientProvider>,
    );
  };
  it('a lira order: the exact COD, read only, no currency to choose and no database code', () => {
    const { container } = show('SYP_NEW', 3000);
    expect(screen.getByTestId('cod-to-collect').textContent).toContain('3,000 SYP');
    expect(screen.queryByTestId('cod-currency-choice')).toBeNull();
    expect(container.textContent).not.toContain('SYP_NEW');
  });
  it('a prepaid lira order: nothing to collect', () => {
    show('SYP_NEW', null);
    expect(screen.getByTestId('cod-to-collect').textContent).toContain('Nothing to collect');
  });
  it('a dollar order keeps the choice', () => {
    show('USD', 45.5);
    expect(screen.getByTestId('cod-currency-choice')).toBeTruthy();
    expect(screen.queryByTestId('cod-to-collect')).toBeNull();
  });
});

describe('carrier prices on the screens (A12)', () => {
  const quote = (carrierId: string, price: number, currency: string) => ({ carrierId, carrierName: carrierId, serviceId: `${carrierId}:1`, serviceName: carrierId, available: true, price, currency });
  const wrap = (node: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>{node}</ToastProvider></QueryClientProvider>);
  beforeEach(() => {
    document.documentElement.lang = 'en';
    document.documentElement.dir = 'ltr';
    setManagedFxSnapshot(null);
  });
  afterEach(() => {
    cleanup();
    signedIn.role = 'super_admin';
    setManagedFxSnapshot(null);
    vi.restoreAllMocks();
  });
  const cards = () => wrap(<ShippingCarrierCards providers={[]} quotes={[quote('BABEL_EXPRESS', 480, 'SYP_NEW'), quote('SILA_SY', 3.5, 'USD')] as never} errors={[]} selectedCarrierId="" selectedServiceId="" onSelect={() => undefined} />);

  it('without a rate: both prices, no "Best Price", and the reason', async () => {
    vi.spyOn(ShippingApi, 'getFx').mockResolvedValue({ usable: false, activeRate: null } as never);
    const { container } = cards();
    expect((await screen.findByTestId('quotes-not-compared')).textContent).toMatch(/not compared/);
    expect(screen.queryByText('Best Price')).toBeNull();
    expect(container.textContent).toContain('480 SYP');
    expect(container.textContent).toContain('$3.50');
    expect(container.textContent).not.toMatch(/SYP_NEW|old/i);
  });
  it.each([
    ['super_admin', 'SYP', true],
    ['wh_manager', 'SYP', false],
    ['wh_manager', 'USD', true],
  ] as const)('dollars beside a lira price: %s on a %s order sees them: %s', async (role, preferredCurrency, seen) => {
    signedIn.role = role;
    setManagedFxSnapshot({ usdToSypRate: 12000, source: 'manual', timestamp: '' });
    vi.spyOn(ShippingApi, 'getFx').mockResolvedValue({ usable: true, activeRate: 12000 } as never);
    const { container } = wrap(<ShippingCarrierCards providers={[]} quotes={[quote('BABEL_EXPRESS', 480, 'SYP_NEW')] as never} errors={[]} selectedCarrierId="" selectedServiceId="" onSelect={() => undefined} preferredCurrency={preferredCurrency} />);
    expect(await screen.findByText('480 SYP')).toBeTruthy();
    await waitFor(() => expect(container.textContent?.includes('$4.00')).toBe(seen));
  });
  it.each([[false, 'Not available for this order', /Joud: Cannot take lira\.$/], [true, 'غير متاحة لهذا الطلب', /Joud: لا يحصّل بالليرة\.$/]])('a carrier that cannot take the order is named with its reason (Arabic: %s)', (arabic, title, line) => {
    document.documentElement.dir = arabic ? 'rtl' : 'ltr';
    document.documentElement.lang = arabic ? 'ar' : 'en';
    vi.spyOn(ShippingApi, 'getFx').mockResolvedValue({ usable: false, activeRate: null } as never);
    wrap(<ShippingCarrierCards providers={[]} quotes={[{ ...quote('Joud', 25, 'SYP_NEW'), available: false, unavailableReason: 'Cannot take lira. / لا يحصّل بالليرة.' }] as never} errors={[]} selectedCarrierId="" selectedServiceId="" onSelect={() => undefined} />);
    const box = screen.getByTestId('quotes-refused');
    expect(box.textContent).toContain(title);
    expect(box.querySelector('li')!.textContent).toMatch(line);
    expect(screen.queryByText(arabic ? 'اختيار' : 'Select')).toBeNull();
  });
  it('with 140: 480 SYP is the best price', async () => {
    vi.spyOn(ShippingApi, 'getFx').mockResolvedValue({ usable: true, activeRate: 14000, activeSource: 'manual' } as never);
    cards();
    expect(await screen.findByText('Best Price')).toBeTruthy();
    expect(document.body.textContent).toMatch(/480 SYP.*≈ \$3\.43/);
    expect(document.body.textContent).toMatch(/\$3\.50.*≈ 490 SYP/);
    expect(screen.queryByTestId('quotes-not-compared')).toBeNull();
  });
  it('in Arabic the lira reads 480 ل.س', () => {
    document.documentElement.dir = 'rtl';
    document.documentElement.lang = 'ar';
    vi.spyOn(ShippingApi, 'getFx').mockResolvedValue({ usable: false, activeRate: null } as never);
    expect(cards().container.textContent).toContain('480 ل.س');
  });
  it('the bulk estimate is one line per currency', async () => {
    const line = (outboundOrderId: string, q: ReturnType<typeof quote>) => ({
      outboundOrderId, orderNumber: outboundOrderId, omsOrderNumber: null, quotes: [{ ...q, providerCode: q.carrierId, providerName: q.carrierId }],
      selectedProviderCode: q.carrierId, recommendedProviderCode: q.carrierId, recommendedPrice: q.price, recommendedCurrency: q.currency, codAmount: null, codCurrency: null, recommendationNote: null,
    });
    vi.spyOn(ShippingApi, 'bulkPreview').mockResolvedValue({ lines: [line('a', quote('BABEL_EXPRESS', 480, 'SYP_NEW')), line('b', quote('SILA_SY', 3.5, 'USD'))], selectableProviders: [], estimatedTotalCost: null, estimatedCurrency: null } as never);
    wrap(<BulkShippingProcessingModal open outboundOrderIds={['a', 'b']} onClose={() => undefined} />);
    const lines = [...(await screen.findByTestId('bulk-estimate')).children].map((el) => el.textContent);
    expect(lines.sort()).toEqual(['$3.50', '480 SYP']);
  });
});
