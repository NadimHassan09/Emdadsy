/** New lira: who may read and change the rate, asked through the real guards. */
import { type INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { FxRatesService } from './fx-rates.service';
import { MoneyController } from './money.controller';
import { OrderCurrencySwitchService } from './order-currency-switch.service';
import { OrderCurrencyController } from './order-currency.controller';
import { RateApiService } from './rate-api.service';

const rates = { current: jest.fn(), history: jest.fn(), saveManual: jest.fn() };
const rateApi = { settings: jest.fn(), test: jest.fn(), save: jest.fn(), setMode: jest.fn(), check: jest.fn(), decide: jest.fn() };
let app: INestApplication;
let base = '';
let role = 'super_admin';

const currency = { status: jest.fn(), switchTo: jest.fn() };

@Module({
  controllers: [MoneyController, OrderCurrencyController],
  providers: [
    { provide: FxRatesService, useValue: rates },
    { provide: RateApiService, useValue: rateApi },
    { provide: OrderCurrencySwitchService, useValue: currency },
  ],
})
class TestModule {}

beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  app.use((req: { user: unknown }, _res: unknown, next: () => void) => {
    req.user = { id: 'u', role };
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
afterAll(() => app.close());
beforeEach(() => {
  rates.current.mockResolvedValue(null);
  rates.history.mockResolvedValue([]);
  rates.saveManual.mockResolvedValue({});
  for (const fn of [...Object.values(rateApi), ...Object.values(currency)]) fn.mockResolvedValue({});
});

/** The status of a real request, sent as `as`. */
async function ask(as: string, method: string, path: string, body?: unknown): Promise<number> {
  role = as;
  const headers = { 'content-type': 'application/json' };
  return (await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined })).status;
}

const NOBODY = ['finance', 'viewer', 'wh_operator', 'inventory_controller', 'oms_readonly', 'wms_readonly'];

describe('(A1) money/rate: roles', () => {
  it.each(['super_admin', 'wh_manager'])('%s reads the rate and its history', async (r) => {
    expect(await ask(r, 'GET', '/money/rate')).toBe(200);
    expect(await ask(r, 'GET', '/money/rate/history')).toBe(200);
  });

  it.each(NOBODY)('%s reads neither', async (r) => {
    expect(await ask(r, 'GET', '/money/rate')).toBe(403);
    expect(await ask(r, 'GET', '/money/rate/history')).toBe(403);
  });

  it.each(['wh_manager', ...NOBODY])('%s cannot save a rate; nothing reaches the service', async (r) => {
    expect(await ask(r, 'PUT', '/money/rate', { newSypPerUsd: '138.50' })).toBe(403);
    expect(rates.saveManual).not.toHaveBeenCalled();
  });

  it('a super admin saves, and a number instead of the typed text is refused', async () => {
    expect(await ask('super_admin', 'PUT', '/money/rate', { newSypPerUsd: '138.50' })).toBe(200);
    expect(rates.saveManual).toHaveBeenCalledWith('138.50', expect.objectContaining({ id: 'u' }), expect.anything());
    expect(await ask('super_admin', 'PUT', '/money/rate', { newSypPerUsd: 138.5 })).toBe(400);
  });
});

const ID = '00000000-0000-4000-8000-000000000001';
const OWN = { kind: 'custom', name: 'My service', url: 'https://rates.example.com/latest', path: 'rates.SYP' };
const API_ROUTES: Array<[string, string, unknown]> = [
  ['GET', '/money/rate/api', undefined],
  ['POST', '/money/rate/api/test', OWN],
  ['PUT', '/money/rate/api', OWN],
  ['PUT', '/money/rate/mode', { mode: 'manual' }],
  ['POST', '/money/rate/check-now', undefined],
  ['POST', `/money/rate/approve/${ID}`, undefined],
  ['POST', `/money/rate/refuse/${ID}`, undefined],
];

describe('(A2) money/rate/api: roles and what a form may send', () => {
  it.each(API_ROUTES)('%s %s: a super admin only', async (method, path, body) => {
    expect(await ask('super_admin', method, path, body)).toBe(200);
    for (const fn of Object.values(rateApi)) fn.mockClear();
    for (const r of ['wh_manager', ...NOBODY]) expect(await ask(r, method, path, body)).toBe(403);
    for (const fn of Object.values(rateApi)) expect(fn).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: 'other' }],
    [{ ...OWN, url: 'http://rates.example.com/' }],
    [{ ...OWN, url: '' }],
    [{ ...OWN, name: '  ' }],
    [{ ...OWN, path: 'rates SYP' }],
    [{ ...OWN, keyHeader: 'X-Key: a' }],
    [{ ...OWN, keyHeader: 'X-Key', key: 'a\r\nHost: b' }],
    [{ kind: 'custom' }],
  ])('refuses %j before anything is read', async (body) => {
    expect(await ask('super_admin', 'POST', '/money/rate/api/test', body)).toBe(400);
    expect(rateApi.test).not.toHaveBeenCalled();
  });

  it('a private address gets past the form rule, so the address guard answers it with the true reason', async () => {
    expect(await ask('super_admin', 'POST', '/money/rate/api/test', { ...OWN, url: 'https://localhost/rates' })).toBe(200);
  });

  it('the Central Bank needs nothing but its name', async () => {
    expect(await ask('super_admin', 'PUT', '/money/rate/api', { kind: 'central_bank' })).toBe(200);
  });
});

describe('(A3) money/order-currency: roles', () => {
  const body = { to: 'SYP_NEW', typed: 'lira', acceptWarnings: true };

  it.each(['super_admin', 'wh_manager', 'finance', 'viewer', 'wh_operator'])('%s may ask which currency new orders get', async (r) => {
    expect(await ask(r, 'GET', '/money/order-currency')).toBe(200);
  });

  it('only a super admin switches it', async () => {
    for (const r of ['wh_manager', ...NOBODY]) expect(await ask(r, 'POST', '/money/order-currency', body)).toBe(403);
    expect(currency.switchTo).not.toHaveBeenCalled();
    expect(await ask('super_admin', 'POST', '/money/order-currency', body)).toBe(200);
    for (const wrong of [{ ...body, to: 'SYP' }, { ...body, typed: undefined }, { ...body, acceptWarnings: 'yes' }]) {
      expect(await ask('super_admin', 'POST', '/money/order-currency', wrong)).toBe(400);
    }
  });
});
