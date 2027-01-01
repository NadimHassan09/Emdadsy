/**
 * D-190: a shop copies a text from the portal into its AI tool, which then changes the shop's program by it. So what the
 * text says about this API is checked here against the API itself: the example order, the address, the headers.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { OmsOrderStatus } from '@prisma/client';

import type { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { APP_VALIDATION_OPTIONS, AppValidationPipe } from '../../../common/validation/app-validation-pipe';
import { API_BASE_URL } from './canonical-api-docs';
import { ExternalCreateOmsOrderDto } from './dto/external-create-oms-order.dto';
import { ExternalOmsService } from './external-oms.service';

const root = resolve(__dirname, '../../../../..');
const source = readFileSync(resolve(root, 'client-frontend/src/data/shop-guide.ts'), 'utf8').replace(/\r/g, '');
const example = JSON.parse(/const EXAMPLE = `([^`]+)`/.exec(source)![1]);
const client = { id: 'u', companyId: 'c', role: 'client_admin' } as ClientPrincipal;
const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

function api(existing: object | null = null) {
  const saved = { id: 'o', orderNumber: 'OMS-1', status: OmsOrderStatus.waiting_for_confirmation, lines: [] };
  const oms = {
    findByExternalReference: jest.fn().mockResolvedValue(existing),
    findOne: jest.fn().mockResolvedValue(saved),
    newOrderCurrency: jest.fn().mockResolvedValue('SYP_NEW'),
    resolveSkus: jest.fn().mockResolvedValue(new Map([['SKU-100', 'p']])),
    createFromApi: jest.fn().mockResolvedValue(saved),
  };
  const geo = { lookupBoundary: jest.fn().mockResolvedValue(null), findGovernorateByName: jest.fn().mockResolvedValue(null), findCityByName: jest.fn().mockResolvedValue(null) };
  const pipe = new AppValidationPipe(APP_VALIDATION_OPTIONS);
  const send = async (change: object = {}) => {
    const dto = await pipe.transform({ ...example, requiredShipDate: tomorrow, ...change }, { type: 'body', metatype: ExternalCreateOmsOrderDto });
    return new ExternalOmsService(oms as never, geo as never).create(client, dto);
  };
  return { oms, send };
}
const fieldsOf = (p: Promise<unknown>) => p.then(() => null, (e: { getResponse: () => { fields: Record<string, string> } }) => e.getResponse().fields);

describe('the text for the AI tool of a shop says what this API does', () => {
  it('its example order is accepted as it is, and the customer pays 2 x 1500', async () => {
    const { oms, send } = api();
    await expect(send()).resolves.toMatchObject({ orderNumber: 'OMS-1', idempotentReplay: false });
    expect(oms.createFromApi.mock.calls[0][1]).toMatchObject({ currency: 'SYP', lines: [{ requestedQuantity: 2, unitPrice: 1500 }] });
  });

  it.each([['no currency', { currency: undefined }], ['dollars', { currency: 'USD' }]])('refused: %s, and "fields" names it', async (_, change) => {
    expect(Object.keys((await fieldsOf(api().send(change)))!)).toEqual(['currency']);
  });

  it('a prepaid order without a price is accepted; COD without one is not', async () => {
    const lines = [{ sku: 'SKU-100', quantity: 2 }];
    await expect(api().send({ paymentMethod: 'Prepaid', lines })).resolves.toBeDefined();
    expect(await fieldsOf(api().send({ lines }))).toHaveProperty('unitPrice');
  });

  it('a price with decimals is refused', async () => {
    await expect(api().send({ lines: [{ sku: 'SKU-100', quantity: 2, unitPrice: 1500.5 }] })).rejects.toThrow();
  });

  it('the same externalOrderId again gives the saved order and adds nothing', async () => {
    const { oms, send } = api({ id: 'o' });
    await expect(send()).resolves.toMatchObject({ idempotentReplay: true });
    expect(oms.createFromApi).not.toHaveBeenCalled();
  });

  it('the address and the headers are the real ones, in both languages', () => {
    expect(source.split(`POST ${API_BASE_URL}/oms/orders`)).toHaveLength(3);
    const guard = readFileSync(resolve(__dirname, 'api-key.guard.ts'), 'utf8').toLowerCase();
    expect(guard).toContain('x-api-key');
    expect(guard).toContain('x-api-secret');
    expect(source.split('X-API-Key')).toHaveLength(3);
    expect(source.split('X-API-Secret')).toHaveLength(3);
  });
});
