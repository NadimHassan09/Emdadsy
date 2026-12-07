import { BadRequestException } from '@nestjs/common';
import { DeliveryJoudAdapter } from './delivery-joud.adapter';

describe('DeliveryJoudAdapter area resolution', () => {
  const credentials = { username: 'u', password: 'p' };
  const areas = [
    { id: 101, name: 'دمشق - المزة', delivery_fee: 15000 },
    { id: 102, name: 'دمشق - المالكي', delivery_fee: 15000 },
  ];
  let http: { call: jest.Mock };
  let adapter: DeliveryJoudAdapter;

  const input = (neighborhood: string) =>
    ({
      reference: 'T-1',
      receiver: {
        name: 'Test',
        phoneCountry: '963',
        phoneLocal: '944000000',
        address: 'Test',
        lat: 0,
        lng: 0,
        city: 'دمشق',
        neighborhood,
      },
      packageType: 'box',
      weightKg: 1,
      contents: 'TEST',
      deliveryType: 'address',
      pickupType: 'address',
      payer: 'sender',
    }) as any;

  beforeEach(() => {
    http = {
      call: jest.fn(async (method: string) => {
        if (method === 'get_areas') return { code: 200, response: areas };
        if (method === 'order_types') return { code: 200, response: [] };
        return { code: 200, response: { id: 1, Sequence: '39600111' } };
      }),
    };
    adapter = new DeliveryJoudAdapter(http as any);
  });

  it('sends with the exactly matching area', async () => {
    await adapter.createShipment(credentials as any, input('المالكي'));
    const create = http.call.mock.calls.find((c) => c[0] === 'create_order');
    expect(create?.[2].customer_area).toBe('دمشق - المالكي');
  });

  it('refuses to send when there is no exact area match', async () => {
    await expect(adapter.createShipment(credentials as any, input('كفرسوسة'))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(http.call.mock.calls.some((c) => c[0] === 'create_order')).toBe(false);
  });
});
