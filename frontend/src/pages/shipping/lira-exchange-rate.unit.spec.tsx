/** @vitest-environment jsdom */
/** New lira, tasks A1 and A2: typing the rate, reading it from an API, and the switch between the two. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MoneyApi, type RateApiView, type RateView } from '../../api/money';
import { ExchangeRatePanel } from '../../components/shipping/ExchangeRatePanel';
import { ToastProvider } from '../../components/ToastProvider';
import { serverText } from '../../lib/ui-text';

const RATE: RateView = { newSypPerUsd: '145', source: 'manual', sourceName: null, since: '2026-12-27T10:00:00Z', mode: 'manual', setBy: 'Yousef' };
const SETTINGS: RateApiView = {
  mode: 'manual', kind: 'central_bank', name: null, url: null, path: null, keyHeader: null, hasKey: false, oldLira: false,
  lastGoodAt: null, error: null, waiting: null,
};
const refused = (code: string, fields?: Record<string, string>) => Object.assign(new Error('server text'), { code, fields });

function show(canEdit = true, rate: RateView | null = RATE, settings: Partial<RateApiView> = {}) {
  vi.mocked(MoneyApi.rate).mockResolvedValue(rate);
  vi.mocked(MoneyApi.apiSettings).mockResolvedValue({ ...SETTINGS, ...settings });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <ExchangeRatePanel canEdit={canEdit} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const dialog = () => screen.findByRole('dialog');

beforeEach(() => {
  vi.spyOn(MoneyApi, 'rate').mockResolvedValue(RATE);
  vi.spyOn(MoneyApi, 'history').mockResolvedValue([]);
  vi.spyOn(MoneyApi, 'apiSettings').mockResolvedValue(SETTINGS);
  vi.spyOn(MoneyApi, 'saveRate').mockResolvedValue(RATE);
  vi.spyOn(MoneyApi, 'testApi').mockResolvedValue({ newSypPerUsd: '138.50', date: '2026-12-27' });
  vi.spyOn(MoneyApi, 'saveApi').mockResolvedValue(SETTINGS);
  vi.spyOn(MoneyApi, 'setMode').mockResolvedValue({ ...SETTINGS, mode: 'api' });
  vi.spyOn(MoneyApi, 'checkNow').mockResolvedValue({ result: 'same' });
  vi.spyOn(MoneyApi, 'decide').mockResolvedValue(SETTINGS);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('(A1) the rate, typed by hand', () => {
  it('shows one number in new lira, who typed it, and what it is used for', async () => {
    show();
    expect(await screen.findByText('145 SYP for one dollar')).toBeInTheDocument();
    expect(screen.getByText(/Typed by hand by Yousef/)).toBeInTheDocument();
    expect(screen.getByText('Used for every settlement, except one that has its own special rate.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/old SYP|SYP_NEW|USD only/);
  });

  it('138.50 is sent as it was typed', async () => {
    show();
    await screen.findByLabelText('SYP for one dollar');
    type('SYP for one dollar', '138.50');
    fireEvent.click(button('Save'));
    await waitFor(() => expect(MoneyApi.saveRate).toHaveBeenCalledWith({ newSypPerUsd: '138.50', confirmBigChange: undefined }));
  });

  it.each(['13850', '19.99', '2001', '-5', '0', '', 'abc', '١٣٨', '138.12345'])('%s is refused on the screen, and nothing is sent', async (typed) => {
    show();
    await screen.findByLabelText('SYP for one dollar');
    type('SYP for one dollar', typed);
    fireEvent.click(button('Save'));
    expect(await screen.findByText('Between 20 and 2,000 SYP for one dollar')).toHaveClass('text-danger-600');
    expect(MoneyApi.saveRate).not.toHaveBeenCalled();
  });

  it('more than 25% away: asks with both numbers; Cancel saves nothing, "Yes, this is right" saves', async () => {
    show();
    vi.mocked(MoneyApi.saveRate).mockRejectedValueOnce(refused('RATE_BIG_CHANGE', { current: '145', next: '185' }));
    await screen.findByLabelText('SYP for one dollar');
    type('SYP for one dollar', '185');
    fireEvent.click(button('Save'));
    const box = await dialog();
    expect(box).toHaveTextContent('145');
    expect(box).toHaveTextContent('185');
    fireEvent.click(within(box).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(MoneyApi.saveRate).toHaveBeenCalledTimes(1);

    vi.mocked(MoneyApi.saveRate).mockRejectedValueOnce(refused('RATE_BIG_CHANGE', { current: '145', next: '185' }));
    fireEvent.click(button('Save'));
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Yes, this is right' }));
    await waitFor(() => expect(MoneyApi.saveRate).toHaveBeenLastCalledWith({ newSypPerUsd: '185', confirmBigChange: true }));
  });

  it('no rate yet: says what does not work without one', async () => {
    show(true, null);
    expect(await screen.findByText('No exchange rate yet')).toBeInTheDocument();
  });

  it('a warehouse manager reads the rate and its history; no form, no switch, no request for the API settings', async () => {
    vi.mocked(MoneyApi.history).mockResolvedValue([
      { id: '1', newSypPerUsd: '145', source: 'manual', sourceName: null, status: 'usable', bulletinDate: null, note: null, by: 'Yousef', at: RATE.since, inUse: true },
    ]);
    show(false);
    expect(await screen.findByText('145 SYP for one dollar')).toBeInTheDocument();
    expect(await screen.findByText('In use')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'From an API' })).toBeNull();
    expect(MoneyApi.apiSettings).not.toHaveBeenCalled();
  });
});

describe('serverText: a message in two languages is shown in one', () => {
  it.each([
    ['Type the key. / اكتب المفتاح.', 'Type the key.', 'اكتب المفتاح.'],
    ['Must start with https://. / يجب أن يبدأ العنوان بـ https://.', 'Must start with https://.', 'يجب أن يبدأ العنوان بـ https://.'],
    ['One. / واحد.; Two. / اثنان.', 'One.; Two.', 'واحد.; اثنان.'],
    ['Only English, A / B', 'Only English, A / B', 'Only English, A / B'],
  ])('%s', (message, en, ar) => {
    expect(serverText(message)).toBe(en);
    document.documentElement.dir = 'rtl';
    expect(serverText(message)).toBe(ar);
    document.documentElement.dir = '';
  });
});

describe('(A2) the rate, from an API', () => {
  const openApi = async () => {
    await screen.findByText(/for one dollar|No exchange rate yet/);
    fireEvent.click(await screen.findByRole('button', { name: 'From an API' }));
  };

  it('looking at the API side changes nothing; the Central Bank is used after a test and a yes to both numbers', async () => {
    show();
    await openApi();
    expect(button('Use this rate')).toBeDisabled();
    fireEvent.click(button('Test'));
    expect(await screen.findByText(/The API says 138\.50 SYP for one dollar/)).toHaveTextContent('2026-12-27');
    expect(MoneyApi.setMode).not.toHaveBeenCalled();
    fireEvent.click(button('Use this rate'));
    const box = await dialog();
    expect(box).toHaveTextContent('Now 145. The API says 138.50. Use it?');
    fireEvent.click(within(box).getByRole('button', { name: 'Yes, use it' }));
    await waitFor(() => expect(MoneyApi.setMode).toHaveBeenCalledWith({ mode: 'api', expectedRate: '138.50' }));
    expect(MoneyApi.saveApi).toHaveBeenCalledWith({ kind: 'central_bank' });
  });

  it('the API moved between the question and the yes: asks again with the new number', async () => {
    show();
    await openApi();
    fireEvent.click(button('Test'));
    await screen.findByText(/The API says/);
    fireEvent.click(button('Use this rate'));
    vi.mocked(MoneyApi.setMode).mockRejectedValueOnce(refused('RATE_MOVED', { next: '139.25' }));
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Yes, use it' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('The API says 139.25'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Yes, use it' }));
    await waitFor(() => expect(MoneyApi.setMode).toHaveBeenLastCalledWith({ mode: 'api', expectedRate: '139.25' }));
  });

  const fillOwn = () => {
    fireEvent.click(button('Add an API'));
    type('Name', 'My service');
    type('Address', 'https://rates.example.com/latest');
    type('Place of the number', 'rates.SYP');
  };

  it('an own API: a wrong place says so and saving stays off; changing the form after a good test needs a new test', async () => {
    show();
    await openApi();
    fillOwn();
    vi.mocked(MoneyApi.testApi).mockRejectedValueOnce(refused('RATE_API_NO_VALUE'));
    fireEvent.click(button('Test'));
    expect(await screen.findByText('There is no number at this place in the answer.')).toBeInTheDocument();
    expect(button('Use this rate')).toBeDisabled();
    fireEvent.click(button('Test'));
    await screen.findByText(/The API says/);
    expect(button('Use this rate')).toBeEnabled();
    type('Place of the number', 'rates.EUR');
    expect(button('Use this rate')).toBeDisabled();
    expect(screen.queryByText(/The API says/)).toBeNull();
  });

  it('LiraScope is one click: nothing to type, and it still needs a good test', async () => {
    show();
    await openApi();
    fireEvent.click(button('Add an API'));
    fireEvent.click(button('Fill in LiraScope'));
    expect(screen.getByLabelText('Address')).toHaveValue('https://lirascope.syria-cloud.sy/api/v1/rates/latest?currencies=USD');
    expect(button('Use this rate')).toBeDisabled();
    fireEvent.click(button('Test'));
    await waitFor(() => expect(MoneyApi.testApi).toHaveBeenCalledWith({
      kind: 'custom', name: 'LiraScope', url: 'https://lirascope.syria-cloud.sy/api/v1/rates/latest?currencies=USD', path: 'cbsRates.0.sell', oldLira: false,
    }));
  });

  it('a service in old lira: says it, offers to divide by 100, and tests again that way', async () => {
    show();
    await openApi();
    fillOwn();
    vi.mocked(MoneyApi.testApi).mockRejectedValueOnce(refused('RATE_API_OLD_LIRA', { dividedRate: '129.83' }));
    fireEvent.click(button('Test'));
    expect(await screen.findByText('This service still counts in old lira.')).toBeInTheDocument();
    fireEvent.click(button('Divide by 100 (129.83)'));
    await waitFor(() => expect(MoneyApi.testApi).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'custom', oldLira: true })));
  });

  it('a saved key is never shown; it is sent only when typed again', async () => {
    show(true, RATE, { kind: 'custom', name: 'My service', url: 'https://rates.example.com/', path: 'rates.SYP', keyHeader: 'X-Api-Key', hasKey: true });
    await openApi();
    const key = screen.getByLabelText('Key') as HTMLInputElement;
    expect(key.value).toBe('');
    expect(key.type).toBe('password');
    expect(key.placeholder).toBe('Saved');
    fireEvent.click(button('Test'));
    await waitFor(() => expect(MoneyApi.testApi).toHaveBeenCalled());
    expect(vi.mocked(MoneyApi.testApi).mock.calls[0][0]).toEqual({
      kind: 'custom', name: 'My service', url: 'https://rates.example.com/', path: 'rates.SYP', keyHeader: 'X-Api-Key', oldLira: false,
    });
  });

  const ON_API = { ...RATE, newSypPerUsd: '138.5', source: 'cbs_bulletin', mode: 'api', setBy: null } as RateView;

  it('reading from the API: says from where, and a failure is shown while the rate stays', async () => {
    show(true, ON_API, { mode: 'api', error: 'timeout', lastGoodAt: '2026-12-27T10:10:00Z' });
    expect(await screen.findByText('138.50 SYP for one dollar')).toBeInTheDocument();
    expect(screen.getByText(/From the Central Bank of Syria/)).toBeInTheDocument();
    expect(await screen.findByText(/The service took more than 15 seconds to answer\./)).toBeInTheDocument();
    fireEvent.click(button('Check now'));
    await waitFor(() => expect(MoneyApi.checkNow).toHaveBeenCalledTimes(1));
  });

  it('back to by hand: the last rate stays', async () => {
    show(true, ON_API, { mode: 'api' });
    await screen.findByText('138.50 SYP for one dollar');
    fireEvent.click(await screen.findByRole('button', { name: 'By hand' }));
    fireEvent.click(button('Stop reading the API and keep 138.50'));
    await waitFor(() => expect(MoneyApi.setMode).toHaveBeenCalledWith({ mode: 'manual' }));
    expect(MoneyApi.saveRate).not.toHaveBeenCalled();
  });

  it.each([['Accept', 'approve'], ['Refuse', 'refuse']] as const)('a waiting rate: %s', async (name, answer) => {
    show(true, ON_API, { mode: 'api', waiting: { id: 'w1', newSypPerUsd: '175', source: 'cbs_bulletin', sourceName: null, bulletinDate: '2026-12-28', at: RATE.since } });
    expect(await screen.findByText('A new rate waits for your answer')).toBeInTheDocument();
    expect(screen.getByText(/from 138\.50 to 175/)).toBeInTheDocument();
    fireEvent.click(button(name));
    await waitFor(() => expect(MoneyApi.decide).toHaveBeenCalledWith('w1', answer));
  });
});
