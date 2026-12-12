/** Owner 2026-12-12: every write refreshes the related open pages; reads and previews do not. */
import { of } from 'rxjs';

import { companyForWrite, HttpWriteAnnounceInterceptor, mutationForWrite } from './http-write-announce';
import { MODULE_REGISTRY } from './module-registry.data';

describe('mutationForWrite', () => {
  it.each([
    ['POST', '/api/oms/orders/abc/cancel-shipment', 'OmsOrderEvent'],
    ['POST', '/api/oms/orders/abc/adjust-shipping-fee', 'OmsOrderEvent'],
    ['POST', '/api/client/oms/orders', 'OmsOrderEvent'],
    ['PATCH', '/api/shipping/providers/SENA_EXPRESS', 'OmsOrderEvent'],
    ['POST', '/api/oms/returns/r1/receive', 'OmsReturnEvent'],
    ['POST', '/api/finance/settlements', 'FinanceChanged'],
    ['POST', '/api/client/settlements/s1/accept', 'FinanceChanged'],
    ['POST', '/api/cod/records/r1/mark-paid', 'CodUpdated'],
    ['DELETE', '/api/products/p1', 'ProductUpdated'],
    ['PUT', '/api/users/u1', 'UserUpdated'],
    ['POST', '/api/inbound-orders/i1/confirm', 'InboundUpdated'],
    ['POST', '/api/outbound-orders/o1/approve', 'OutboundUpdated'],
  ])('%s %s -> %s', (method, url, expected) => {
    expect(mutationForWrite(method, url)).toBe(expected);
  });

  it.each([
    ['GET', '/api/oms/orders'],
    ['POST', '/api/shipping/rates'],
    ['POST', '/api/oms/orders/abc/cancel-revert-preview'],
    ['POST', '/api/oms/orders/delete-check'],
    ['POST', '/api/auth/login'],
    ['POST', '/api/client/auth/refresh'],
    ['POST', '/api/shipping/webhooks/SENA_EXPRESS'],
    ['POST', '/api/reports/generate'],
    ['POST', '/api/assistant/chat'],
    ['POST', '/api/oms/orders/abc/waybill'],
  ])('%s %s announces nothing', (method, url) => {
    expect(mutationForWrite(method, url)).toBeNull();
  });

  it('every mutation it can announce exists in the module registry', () => {
    const urls = ['oms', 'client/oms/returns', 'return-orders', 'shipping', 'outbound-orders', 'inbound-orders', 'finance',
      'client/finances', 'cod', 'billing', 'products', 'inventory', 'client/stock', 'adjustments', 'tasks', 'workflows',
      'cycle-count', 'companies', 'users', 'warehouses', 'locations', 'forms', 'final-contracts', 'documents'];
    for (const u of urls) {
      const id = mutationForWrite('POST', `/api/${u}/x`);
      expect(id).not.toBeNull();
      expect(MODULE_REGISTRY[id!]).toBeDefined();
    }
  });

  it('finance pages are refreshed by order, COD and finance changes', () => {
    expect(MODULE_REGISTRY.FinanceChanged!.admin).toContain('finance');
    expect(MODULE_REGISTRY.FinanceChanged!.client).toContain('finance');
    expect(MODULE_REGISTRY.OmsOrderEvent!.admin).toContain('finance');
    expect(MODULE_REGISTRY.CodUpdated!.admin).toContain('finance');
  });
});

describe('companyForWrite', () => {
  it('uses the client user company, else the company in the response', () => {
    expect(companyForWrite({ companyId: 'c1' }, { companyId: 'c2' })).toBe('c1');
    expect(companyForWrite({ companyId: null }, { companyId: 'c2' })).toBe('c2');
    expect(companyForWrite(undefined, { success: true, data: { companyId: 'c3' } })).toBe('c3');
    expect(companyForWrite(undefined, null)).toBeNull();
  });
});

describe('HttpWriteAnnounceInterceptor', () => {
  const ctx = (method: string, url: string, user?: object) =>
    ({ getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ method, url, originalUrl: url, user }) }) }) as never;

  it('announces after a successful write, with the tenant from the response', (done) => {
    const bus = { publish: jest.fn() };
    const it = new HttpWriteAnnounceInterceptor(bus as never);
    it.intercept(ctx('POST', '/api/oms/orders/o1/cancel-shipment', { id: 'u1', companyId: null }), { handle: () => of({ id: 'o1', companyId: 'acme' }) })
      .subscribe(() => {
        expect(bus.publish).toHaveBeenCalledWith({ mutationId: 'OmsOrderEvent', companyId: 'acme', userId: 'u1' });
        done();
      });
  });

  it('does not announce a read or a failed write', (done) => {
    const bus = { publish: jest.fn() };
    const it = new HttpWriteAnnounceInterceptor(bus as never);
    it.intercept(ctx('GET', '/api/oms/orders'), { handle: () => of([]) }).subscribe(() => {
      expect(bus.publish).not.toHaveBeenCalled();
      it.intercept(ctx('POST', '/api/oms/orders'), {
        handle: () => new (require('rxjs').Observable)((s: { error: (e: Error) => void }) => s.error(new Error('400'))),
      }).subscribe({ error: () => { expect(bus.publish).not.toHaveBeenCalled(); done(); } });
    });
  });
});
