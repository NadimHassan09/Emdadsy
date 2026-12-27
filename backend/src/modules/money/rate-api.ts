import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { assertSafeOutboundUrl } from '../../common/security/ssrf-guard';
import { readJsonPath } from '../shipping/fx-custom-config';
import { parseBulletin } from './cbs-bulletin';
import { RateApiError } from './rate-api.error';

/** Where "new lira for one dollar" is read from: the ready-made Central Bank page, or an API that was added. */
export type RateApi =
  | { kind: 'central_bank' }
  | {
      kind: 'custom';
      name: string;
      url: string;
      /** Place of the number in the answer, for example "rates.SYP". */
      path: string;
      keyHeader?: string;
      key?: string;
      /** The service still counts in old lira: divide by 100. */
      oldLira: boolean;
    };

export const CENTRAL_BANK_URL = 'https://cb.gov.sy/fx/4';
export const RATE_MIN = 20;
export const RATE_MAX = 2_000;
/** Above RATE_MAX and up to here, the service still counts in old lira. */
const OLD_LIRA_MAX = 200_000;
const OLD_PER_NEW = 100;

const TIME_LIMIT_MS = 15_000;
const SIZE_LIMIT = 1024 * 1024;
const MAX_REDIRECTS = 3;

/** Reads the rate once and saves nothing. Throws `RateApiError`: the rate in use then stays as it is. */
export async function readRate(
  api: RateApi,
  fetchImpl: typeof fetch = fetch,
): Promise<{ newSypPerUsd: string; date: string | null }> {
  if (api.kind === 'central_bank') {
    const newest = parseBulletin(await download(CENTRAL_BANK_URL, { accept: 'text/html' }, fetchImpl))[0];
    return { newSypPerUsd: believable(new Prisma.Decimal(newest.sell)), date: newest.date };
  }

  const headers: Record<string, string> = { accept: 'application/json' };
  if (api.keyHeader && api.key) headers[api.keyHeader] = api.key;
  const answer = await download(api.url, headers, fetchImpl);
  let body: unknown;
  try {
    body = JSON.parse(answer);
  } catch {
    throw new RateApiError('not_json', 'The answer is not JSON.');
  }
  const found = readJsonPath(body, api.path);
  if (found === undefined || found === null) throw new RateApiError('no_value', `There is nothing at "${api.path}" in the answer.`);
  const isNumber = typeof found === 'number' || (typeof found === 'string' && /^-?\d+(\.\d+)?$/.test(found.trim()));
  if (!isNumber) throw new RateApiError('not_a_number', `What is at "${api.path}" is not a number.`);
  const rate = new Prisma.Decimal(typeof found === 'string' ? found.trim() : (found as number));
  return { newSypPerUsd: believable(api.oldLira ? rate.div(OLD_PER_NEW) : rate), date: null };
}

function believable(rate: Prisma.Decimal): string {
  if (rate.gte(RATE_MIN) && rate.lte(RATE_MAX)) return rate.toFixed(2);
  if (rate.gt(RATE_MAX) && rate.lte(OLD_LIRA_MAX)) {
    throw new RateApiError('old_lira', `${rate} looks like old lira.`, rate.div(OLD_PER_NEW).toFixed(2));
  }
  throw new RateApiError('out_of_range', `${rate} is not between ${RATE_MIN} and ${RATE_MAX} SYP for one dollar.`);
}

/** One GET: public HTTPS addresses only, the same host all the way, 15 seconds and 1 MB at most. */
async function download(url: string, headers: Record<string, string>, fetchImpl: typeof fetch): Promise<string> {
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeUp = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new RateApiError('timeout', 'No answer in 15 seconds.'));
      stop.abort();
    }, TIME_LIMIT_MS);
  });
  try {
    return await Promise.race([get(url, headers, fetchImpl, stop.signal), timeUp]);
  } catch (err) {
    if (err instanceof RateApiError) throw err;
    throw new RateApiError('unreachable', 'The service could not be reached.');
  } finally {
    clearTimeout(timer);
  }
}

async function get(url: string, headers: Record<string, string>, fetchImpl: typeof fetch, signal: AbortSignal): Promise<string> {
  let address = await publicAddress(url, 'address_refused');
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    // Redirects by hand: the key must never travel to a host that an answer names.
    const res = await fetchImpl(address, { headers, signal, redirect: 'manual' });
    const target = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (target !== null) {
      await res.body?.cancel();
      const next = URL.canParse(target, address.href) ? new URL(target, address) : null;
      if (next?.protocol !== 'https:' || next.host !== address.host) {
        throw new RateApiError('redirect_refused', 'The address sends to another host.');
      }
      address = await publicAddress(next.href, 'redirect_refused');
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new RateApiError('key_refused', `The service refused the key (HTTP ${res.status}).`);
    if (!res.ok) throw new RateApiError('service_error', `The service answered HTTP ${res.status}.`);
    return limitedText(res);
  }
  throw new RateApiError('redirect_refused', 'The address keeps redirecting.');
}

async function publicAddress(url: string, code: 'address_refused' | 'redirect_refused'): Promise<URL> {
  try {
    return await assertSafeOutboundUrl(url);
  } catch (err) {
    if (err instanceof BadRequestException) throw new RateApiError(code, err.message);
    throw err;
  }
}

async function limitedText(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString('utf8');
    size += value.byteLength;
    if (size > SIZE_LIMIT) {
      await reader.cancel();
      throw new RateApiError('too_big', 'The answer is larger than 1 MB.');
    }
    chunks.push(value);
  }
}
