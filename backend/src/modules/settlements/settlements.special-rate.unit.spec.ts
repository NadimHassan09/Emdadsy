/** D-174 (task B4): who may send a special rate for one settlement, and what is let through, asked through the real guards. */
import { type INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { SettlementClientPdfService } from './settlement-client-pdf';
import { SettlementsController } from './settlements.controller';
import { SettlementsService } from './settlements.service';

const settlements = { setRate: jest.fn(), settle: jest.fn() };
let app: INestApplication;
let base = '';
let role = 'super_admin';
const switchWas = process.env.FINANCE_SETTLEMENTS_ENABLED;

@Module({
  controllers: [SettlementsController],
  providers: [
    { provide: SettlementsService, useValue: settlements },
    { provide: SettlementClientPdfService, useValue: {} },
  ],
})
class TestModule {}

beforeAll(async () => {
  process.env.FINANCE_SETTLEMENTS_ENABLED = 'true';
  app = await NestFactory.create(TestModule, { logger: false });
  app.use((req: { user: unknown }, _res: unknown, next: () => void) => {
    req.user = { id: 'u', role };
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
afterAll(async () => {
  await app.close();
  if (switchWas === undefined) delete process.env.FINANCE_SETTLEMENTS_ENABLED;
  else process.env.FINANCE_SETTLEMENTS_ENABLED = switchWas;
});
beforeEach(() => settlements.setRate.mockReset().mockResolvedValue({}));

const ID = '3f0f7f6e-5f0c-4c0e-9f55-0a9d2f1b7c11';
async function put(as: string, body: unknown): Promise<number> {
  role = as;
  const headers = { 'content-type': 'application/json' };
  return (await fetch(`${base}/finance/settlements/${ID}/rate`, { method: 'PUT', headers, body: JSON.stringify(body) })).status;
}

describe('(B4) PUT /finance/settlements/:id/rate', () => {
  it('a super admin sends a rate, null for the global one, and a yes to a big change', async () => {
    for (const body of [{ newSypPerUsd: '130' }, { newSypPerUsd: null }, { newSypPerUsd: '185', confirmBigChange: true }]) {
      expect(await put('super_admin', body)).toBe(200);
      expect(settlements.setRate).toHaveBeenLastCalledWith(expect.objectContaining({ role: 'super_admin' }), ID, body);
    }
  });

  it.each(['wh_manager', 'finance', 'viewer', 'wh_operator', 'client_admin'])('%s gets 403', async (r) => {
    expect(await put(r, { newSypPerUsd: '130' })).toBe(403);
    expect(settlements.setRate).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ newSypPerUsd: 130 }], [{ newSypPerUsd: '130', confirmBigChange: 'yes' }], [{ newSypPerUsd: '1'.repeat(30) }], [{ newSypPerUsd: '130', companyId: 'x' }]])(
    '%j is refused before anything is read',
    async (body) => {
      expect(await put('super_admin', body)).toBe(400);
      expect(settlements.setRate).not.toHaveBeenCalled();
    },
  );
});

describe('(B5) POST /finance/settlements/:id/settle', () => {
  const pay = async (body: unknown, as = 'finance') => {
    role = as;
    const headers = { 'content-type': 'application/json' };
    return (await fetch(`${base}/finance/settlements/${ID}/settle`, { method: 'POST', headers, body: JSON.stringify(body) })).status;
  };
  beforeEach(() => settlements.settle.mockReset().mockResolvedValue({}));

  it('the currency may be SYP, USD or left out', async () => {
    for (const body of [{ paymentReference: 'R-1' }, { paymentReference: 'R-1', currency: 'SYP' }, { paymentReference: 'R-2', currency: 'USD' }]) {
      expect(await pay(body)).toBe(201);
      expect(settlements.settle).toHaveBeenLastCalledWith(expect.anything(), ID, body);
    }
  });

  it.each(['SYP_NEW', 'EUR', '', 1])('the currency %j is refused before anything is read', async (currency) => {
    expect(await pay({ paymentReference: 'R-1', currency })).toBe(400);
    expect(settlements.settle).not.toHaveBeenCalled();
  });

  it('somebody who only reads gets 403', async () => expect(await pay({ paymentReference: 'R-1' }, 'viewer')).toBe(403));
});
