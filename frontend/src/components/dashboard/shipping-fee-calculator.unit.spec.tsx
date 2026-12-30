// @vitest-environment jsdom
/** D-187: what the server writes in both languages is shown in the language of the page. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ quote: vi.fn(), fee: vi.fn() }));
vi.mock('../../api/shipping', () => ({
  ShippingApi: {
    listProviders: vi.fn(async () => [{ code: 'BABEL', name: 'Babel', enabled: true, connected: true }]),
    carrierFilterOptions: vi.fn(async () => []),
    getFx: vi.fn(async () => ({ usable: true, activeRate: 140 })),
    quoteRates: h.quote,
    previewClientFee: h.fee,
  },
}));

import { listCities, listDistricts } from '../../data/syria-address';
import { ShippingFeeCalculator } from './ShippingFeeCalculator';

const REASON = ['This carrier does not collect SYP.', 'هذا الناقل لا يحصّل بالليرة السورية.'];
const ERROR = ['The carrier did not answer.', 'لم يرد الناقل.'];
const FEE = ['No shipping rate for this destination.', 'لا يوجد سعر شحن لهذه الوجهة.'];
const both = (t: string[]) => t.join(' / ');

async function calculate() {
  const { container } = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ShippingFeeCalculator companyId="" canSeeOurFee />
    </QueryClientProvider>,
  );
  await screen.findByRole('option', { name: 'Babel' });
  const fill = (id: string, value: string) => fireEvent.change(container.querySelector(`#calc-${id}`)!, { target: { value } });
  const governorate = listCities()[0];
  fill('carrier', 'BABEL');
  fill('governorate', governorate);
  fill('city', listDistricts(governorate)[0]);
  fill('weight', '1');
  fireEvent.click(screen.getByTestId('calculator-submit'));
  await screen.findByTestId('calculator-result');
  return container;
}

beforeEach(() => {
  h.quote.mockResolvedValue({
    quotes: [{ serviceId: 'babel:1', providerName: 'Babel', serviceName: 'Road', price: 0, currency: 'USD', available: false, unavailableReason: both(REASON) }],
    errors: [{ carrierId: 'x', message: both(ERROR) }],
  });
  h.fee.mockRejectedValue({ response: { data: { message: both(FEE) } } });
});
afterEach(() => {
  cleanup();
  document.documentElement.dir = '';
});

it.each([['English', 'ltr', 0], ['Arabic', 'rtl', 1]] as const)('on the %s page every message is in that language only', async (_name, dir, mine) => {
  document.documentElement.dir = dir;
  const page = await calculate();
  for (const text of [REASON, ERROR, FEE]) {
    await vi.waitFor(() => expect(page).toHaveTextContent(text[mine]));
    expect(page).not.toHaveTextContent(text[1 - mine]);
  }
});

it('a message in one language stays as it is', async () => {
  h.quote.mockResolvedValue({ quotes: [{ serviceId: 'babel:1', providerName: 'Babel', price: 0, currency: 'USD', available: false, unavailableReason: 'Max weight 30 kg / parcel' }], errors: [] });
  expect(await calculate()).toHaveTextContent('Max weight 30 kg / parcel');
});
