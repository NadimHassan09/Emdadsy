/** New lira, task A2: reading "new lira for one dollar" from the Central Bank or from an own API. No real network here. */
import { lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CENTRAL_BANK_URL, readRate, type RateApi } from './rate-api';
import { RateApiError } from './rate-api.error';

jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));

const PAGE = readFileSync(join(__dirname, '__fixtures__', 'cbs-2026-12-27.html'), 'utf8');
const own = (over: Partial<Extract<RateApi, { kind: 'custom' }>> = {}): RateApi => ({
  kind: 'custom',
  name: 'My service',
  url: 'https://rates.example.com/latest',
  path: 'rates.SYP',
  oldLira: false,
  ...over,
});
const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init);
const answer = (...answers: Response[]) => {
  const f = jest.fn();
  for (const a of answers) f.mockResolvedValueOnce(a);
  return f as jest.Mock & typeof fetch;
};
async function why(api: RateApi, f: typeof fetch): Promise<RateApiError> {
  try {
    await readRate(api, f);
  } catch (err) {
    expect(err).toBeInstanceOf(RateApiError);
    return err as RateApiError;
  }
  throw new Error('the rate was accepted');
}

beforeEach(() => jest.mocked(lookup).mockResolvedValue([{ address: '8.8.8.8', family: 4 }] as never));
afterEach(() => jest.useRealTimers());

describe('(A2) reading the rate', () => {
  it('Central Bank: the selling price of the newest day, and its date', async () => {
    const f = answer(new Response(PAGE));
    expect(await readRate({ kind: 'central_bank' }, f)).toEqual({ newSypPerUsd: '138.50', date: '2026-12-27' });
    expect(String(f.mock.calls[0][0])).toBe(CENTRAL_BANK_URL);
  });

  it('own API: the number at the given place, also when it is sent as text', async () => {
    expect(await readRate(own(), answer(json({ rates: { SYP: 138.5 } })))).toEqual({ newSypPerUsd: '138.50', date: null });
    expect(await readRate(own(), answer(json({ rates: { SYP: '138.5' } })))).toEqual({ newSypPerUsd: '138.50', date: null });
  });

  it('own API that still counts in old lira: says so and offers the divided number, then uses it', async () => {
    const err = await why(own(), answer(json({ rates: { SYP: 12982.84 } })));
    expect(err.code).toBe('old_lira');
    expect(err.dividedRate).toBe('129.83');
    expect(await readRate(own({ oldLira: true }), answer(json({ rates: { SYP: 12982.84 } })))).toEqual({
      newSypPerUsd: '129.83',
      date: null,
    });
  });

  it.each([
    ['the place is wrong', { rates: { EUR: 0.9 } }, 'no_value'],
    ['the place holds a group, not a number', { rates: { SYP: { sell: 138 } } }, 'not_a_number'],
    ['a text instead of a number', { rates: { SYP: 'soon' } }, 'not_a_number'],
    ['an empty text', { rates: { SYP: '' } }, 'not_a_number'],
    ['0', { rates: { SYP: 0 } }, 'out_of_range'],
    ['7', { rates: { SYP: 7 } }, 'out_of_range'],
    ['a negative number', { rates: { SYP: -138 } }, 'out_of_range'],
    ['more than any old-lira rate', { rates: { SYP: 200001 } }, 'out_of_range'],
  ])('own API: %s', async (_name, body, code) => {
    expect((await why(own(), answer(json(body)))).code).toBe(code);
  });

  it('the limits themselves: 20 and 2,000 are accepted', async () => {
    for (const n of [20, 2000]) expect((await readRate(own(), answer(json({ rates: { SYP: n } })))).newSypPerUsd).toBe(n.toFixed(2));
  });

  it('own API marked as old lira, but the number is new lira: refused, not divided to 1.38', async () => {
    expect((await why(own({ oldLira: true }), answer(json({ rates: { SYP: 138.5 } })))).code).toBe('out_of_range');
  });

  it('a wrong key, an error of the service, and an answer that is no JSON each have their own reason', async () => {
    expect((await why(own(), answer(json({}, { status: 401 })))).code).toBe('key_refused');
    expect((await why(own(), answer(json({}, { status: 403 })))).code).toBe('key_refused');
    expect((await why(own(), answer(json({}, { status: 500 })))).code).toBe('service_error');
    expect((await why(own(), answer(new Response('<html>')))).code).toBe('not_json');
  });

  it('sends the key only in its header, and never writes it in a reason', async () => {
    const f = answer(json({}, { status: 401 }));
    const err = await why(own({ keyHeader: 'X-Api-Key', key: 'top-secret' }), f);
    expect(new Headers(f.mock.calls[0][1].headers).get('x-api-key')).toBe('top-secret');
    expect(String(f.mock.calls[0][0])).not.toContain('top-secret');
    expect(JSON.stringify(err) + err.message).not.toContain('top-secret');
  });

  it.each(['http://rates.example.com/', 'https://localhost/x', 'https://10.0.0.5/x', 'not an address'])(
    'refuses the address %s without calling it',
    async (url) => {
      const f = answer();
      expect((await why(own({ url }), f)).code).toBe('address_refused');
      expect(f).not.toHaveBeenCalled();
    },
  );

  it('refuses a public name that points to a private address, without calling it', async () => {
    jest.mocked(lookup).mockResolvedValue([{ address: '10.0.0.5', family: 4 }] as never);
    const f = answer();
    expect((await why(own(), f)).code).toBe('address_refused');
    expect(f).not.toHaveBeenCalled();
  });

  const moved = (to: string) => new Response(null, { status: 302, headers: { location: to } });
  it('follows a redirect on the same host, and refuses one to another host, to http, or without end', async () => {
    const same = answer(moved('/v2/latest'), json({ rates: { SYP: 138.5 } }));
    expect((await readRate(own(), same)).newSypPerUsd).toBe('138.50');
    expect(String(same.mock.calls[1][0])).toBe('https://rates.example.com/v2/latest');

    for (const to of ['https://other.example.com/', 'http://rates.example.com/latest', 'https://10.0.0.5/']) {
      const f = answer(moved(to));
      expect((await why(own({ keyHeader: 'X-Api-Key', key: 'k' }), f)).code).toBe('redirect_refused');
      expect(f).toHaveBeenCalledTimes(1);
    }
    const endless = jest.fn(async () => moved('/again')) as never;
    expect((await why(own(), endless)).code).toBe('redirect_refused');
  });

  it('gives up after 15 seconds, also when the address itself does not answer', async () => {
    jest.useFakeTimers();
    let signal: AbortSignal | undefined;
    const silent = ((_u: unknown, init: RequestInit) => {
      signal = init.signal!;
      return new Promise(() => undefined);
    }) as never;
    const slow = why(own(), silent);
    await jest.advanceTimersByTimeAsync(15_000);
    expect((await slow).code).toBe('timeout');
    expect(signal?.aborted).toBe(true);

    jest.mocked(lookup).mockReturnValue(new Promise(() => undefined) as never);
    const noName = why(own(), silent);
    await jest.advanceTimersByTimeAsync(15_000);
    expect((await noName).code).toBe('timeout');
  });

  it('stops reading an answer of 5 MB after the first one', async () => {
    let sent = 0;
    const body = new ReadableStream({
      pull(c) {
        sent += 1;
        if (sent > 80) c.close();
        else c.enqueue(new Uint8Array(64 * 1024));
      },
    });
    expect((await why(own(), answer(new Response(body)))).code).toBe('too_big');
    expect(sent).toBeLessThan(25);
  });

  it('a service that is down', async () => {
    const down = jest.fn().mockRejectedValue(new TypeError('fetch failed')) as never;
    expect((await why(own(), down)).code).toBe('unreachable');
  });
});
