/**
 * D-145 (owner 2026-12-18): the client movement payload carries the delivery city of the "reached the
 * delivery city" step and a staff comment that staff shared, but never a carrier name, a staff name, a
 * raw carrier location or an unshared comment. Mocks only.
 */
import { mergeStoredRows, withDeliveryCity } from '../../shipping/movement-events';
import { ClientOmsOrdersService } from './client-oms-orders.service';

const client = { clientId: 'c-1', companyId: 'co-1', userId: 'u-1' } as never;

function adminResult() {
  const rows = [
    {
      id: 'c1',
      createdAt: new Date('2026-12-15T19:42:00Z'),
      eventTimestamp: new Date('2026-12-15T19:42:00Z'),
      eventType: 'EnRoute',
      providerCode: 'BABEL_EXPRESS',
      normalizedStatus: 'in_transit',
      originalCarrierStatus: 'EnRoute',
      eventDescription: 'الشحنة في طريقها مع بابل',
      locationText: 'فرع بابل - دمشق',
      isCarrierEvent: true,
      sourceType: 'webhook',
      status: 'processed',
    },
    {
      id: 's1',
      createdAt: new Date('2026-12-18T10:45:00Z'),
      eventTimestamp: new Date('2026-12-18T10:45:00Z'),
      eventType: 'staff_entry',
      providerCode: 'BABEL_EXPRESS',
      normalizedStatus: 'arrived_delivery_city',
      eventDescription: 'وصلت إلى مدينة التسليم',
      notes: 'التسليم غدا صباحا',
      isCarrierEvent: false,
      sourceType: 'staff',
      status: 'processed',
      actorName: 'Nadim Hassan',
      commentForClient: true,
    },
    {
      id: 's2',
      createdAt: new Date('2026-12-18T11:00:00Z'),
      eventTimestamp: new Date('2026-12-18T11:00:00Z'),
      eventType: 'staff_entry',
      providerCode: 'BABEL_EXPRESS',
      normalizedStatus: 'contacted_no_answer',
      eventDescription: 'تم التواصل مع العميل ولم يتم الرد',
      notes: 'INTERNAL-ONLY the customer is rude',
      isCarrierEvent: false,
      sourceType: 'staff',
      status: 'processed',
      actorName: 'Nadim Hassan',
    },
  ];
  return {
    providerName: 'Babel Express',
    providerCode: 'BABEL_EXPRESS',
    awb: 'AWB-1',
    events: withDeliveryCity(mergeStoredRows([], rows as never), { city: 'حلب', district: 'أتارب' }),
  };
}

async function clientResult() {
  const omsOrders = { getShippingMovement: jest.fn(async () => adminResult()) };
  const service = new ClientOmsOrdersService({} as never, omsOrders as never, {} as never);
  return (await service.getShippingMovement(client, 'o-1')) as { events: Array<Record<string, unknown>> };
}

describe('D-145 client movement payload', () => {
  it('D-145 the delivery-city step carries the city; the shared comment is sent; nothing else leaks', async () => {
    const res = await clientResult();
    const city = res.events.find((e) => e.labelAr === 'وصلت إلى مدينة التسليم')!;
    expect(city.deliveryCity).toBe('حلب');
    expect(city.comment).toBe('التسليم غدا صباحا');
    expect(city.notes).toBeNull();
    const text = JSON.stringify(res);
    for (const leaked of ['Babel', 'بابل', 'BABEL', 'Nadim', 'actorName', 'INTERNAL-ONLY', 'commentForClient', 'AWB-1']) {
      expect(text).not.toContain(leaked);
    }
  });

  it('D-145 an unshared comment and a step other than the delivery city carry neither comment nor city', async () => {
    const res = await clientResult();
    const contact = res.events.find((e) => e.labelAr === 'تم التواصل مع العميل ولم يتم الرد')!;
    expect(contact.comment ?? null).toBeNull();
    expect(contact.deliveryCity ?? null).toBeNull();
  });

  it('D-145 phone numbers in a shared comment are removed before it reaches the client', async () => {
    const omsOrders = {
      getShippingMovement: jest.fn(async () => {
        const r = adminResult();
        r.events = r.events.map((e) => (e.commentForClient ? { ...e, notes: 'اتصل على 0944123456 مع بابل' } : e));
        return r;
      }),
    };
    const service = new ClientOmsOrdersService({} as never, omsOrders as never, {} as never);
    const res = (await service.getShippingMovement(client, 'o-1')) as { events: Array<Record<string, unknown>> };
    const text = JSON.stringify(res);
    expect(text).not.toContain('0944123456');
    expect(text).not.toContain('بابل');
  });
});
