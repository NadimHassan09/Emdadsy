import { ClientPrincipal } from '../../common/auth/client-principal.types';
import { ClientOmsOrdersService } from '../client-portal/oms/client-oms-orders.service';
import { OmsOrdersCsvService } from './oms-orders-csv.service';
import { OmsOrdersService } from './oms-orders.service';

/**
 * Milestone 5 (FIN-0025): every OMS creation path reaches OmsOrdersService.create, where the shared
 * shipping fee step runs (fee from Shipping Fee Rates, or a marked default, FIN-0031). These guards
 * fail if a path starts creating orders some other way, or passes its own fee.
 */
const client: ClientPrincipal = {
  id: 'user-1',
  companyId: 'co-1',
  companyName: 'Company 1',
  fullName: 'Client Admin',
  role: 'client_admin',
  email: 'client@example.com',
};

const order = {
  requiredShipDate: '2099-01-01',
  recipientName: 'Test',
  recipientPhone: '+963944123456',
  city: 'دمشق',
  district: 'دمشق',
  addressLine1: 'حي الروضة - دمشق',
  paymentMethod: 'COD',
  lines: [{ productId: 'p-1', requestedQuantity: 1, unitPrice: 10 }],
};

function clientService() {
  const omsOrders = { create: jest.fn().mockResolvedValue({ id: 'o-1', orderNumber: 'ORD-1' }) };
  const svc = new ClientOmsOrdersService(
    {} as never,
    omsOrders as unknown as OmsOrdersService,
    { syncCompanyOrders: jest.fn() } as never,
  );
  return { svc, omsOrders };
}

describe('Milestone 5: shipping fee on every OMS entry point (FIN-0027, FIN-0029, FIN-0030)', () => {
  it('FIN-0027 a client portal order is created through the shared create and the client cannot set a fee', async () => {
    const { svc, omsOrders } = clientService();
    await svc.create(client, { ...order, shippingFee: 99 } as never);
    expect(omsOrders.create).toHaveBeenCalledTimes(1);
    const payload = omsOrders.create.mock.calls[0][1];
    expect(payload.companyId).toBe('co-1');
    expect(payload).not.toHaveProperty('shippingFee');
  });

  it('FIN-0029 an admin CSV import creates each order through the shared create, never approved at import', async () => {
    const orders = { create: jest.fn().mockResolvedValue({ orderNumber: 'ORD-7' }) };
    const csv = new OmsOrdersCsvService(orders as never);
    jest.spyOn(csv as any, 'parseAndGroup').mockReturnValue({ groups: [], totalRows: 1 });
    jest.spyOn(csv as any, 'validateGroups').mockResolvedValue({
      batchId: 'batch-1',
      errors: [],
      duplicateInDb: 0,
      duplicateInFile: 0,
      invalidOrders: 0,
      _validPayloads: [{ dto: { companyId: 'co-1', ...order }, externalReference: 'R-1', sourceRowNumbers: [2] }],
    });
    const result = await csv.executeImport({ id: 'admin-1', role: 'super_admin' } as never, Buffer.from(''));
    expect(result).toMatchObject({ imported: 1 });
    expect(orders.create).toHaveBeenCalledTimes(1);
    expect(orders.create.mock.calls[0][2]).toMatchObject({ provisionOutbound: false });
  });

  it('FIN-0030 an external API order is created through the shared create with no fee of its own', async () => {
    const { svc, omsOrders } = clientService();
    await svc.createFromApi(client, {
      ...order,
      externalReference: 'EXT-1',
      shippingReceiverLat: 33.5,
      shippingReceiverLng: 36.3,
      shippingFee: 50,
    } as never);
    expect(omsOrders.create).toHaveBeenCalledTimes(1);
    const payload = omsOrders.create.mock.calls[0][1];
    expect(payload.externalReference).toBe('EXT-1');
    expect(payload).not.toHaveProperty('shippingFee');
  });
});
