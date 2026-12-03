import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';

import { OmsController } from '../../oms/oms.controller';
import { ClientOmsOrdersController } from './client-oms-orders.controller';

function routes(controller: { prototype: object }) {
  const proto = controller.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto)
    .filter((k) => k !== 'constructor' && typeof proto[k] === 'function')
    .map((k) => ({
      name: k,
      method: Reflect.getMetadata(METHOD_METADATA, proto[k] as object) as RequestMethod | undefined,
      path: Reflect.getMetadata(PATH_METADATA, proto[k] as object) as string | undefined,
    }))
    .filter((r) => r.method !== undefined);
}

describe('M14 delete entry points', () => {
  it('FIN-0191 the client portal offers no order delete endpoint', () => {
    const deletes = routes(ClientOmsOrdersController).filter((r) => r.method === RequestMethod.DELETE);
    expect(deletes).toEqual([]);
  });

  it('FIN-0191 the admin OMS API has exactly one order delete and a delete check', () => {
    const r = routes(OmsController);
    expect(r.filter((x) => x.method === RequestMethod.DELETE).map((x) => x.path)).toEqual(['orders/:id']);
    expect(r.some((x) => x.method === RequestMethod.GET && x.path === 'orders/:id/delete-check')).toBe(true);
  });
});
