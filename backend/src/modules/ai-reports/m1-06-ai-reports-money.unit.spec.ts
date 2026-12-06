/** M1-06 (D-136 f): AI reports never give a money-hidden role a money entity or a money field. */
import { ForbiddenException } from '@nestjs/common';

import { entityDefForRole, moneyFieldKeys, reportingEntityVisible } from './reporting-query/reporting-money';
import { REPORTING_ENTITIES, validateReportingQuerySpec } from './reporting-query/reporting-schema.allowlist';

const spec = (raw: Record<string, unknown>) => validateReportingQuerySpec(raw);

describe('M1-06 AI reports and money (D-136 f)', () => {
  it('M1-06 the money fields of OMS orders and shipments are recognised', () => {
    expect(moneyFieldKeys(REPORTING_ENTITIES.oms_orders)).toEqual(expect.arrayContaining(['subtotal']));
    expect(moneyFieldKeys(REPORTING_ENTITIES.carrier_shipments)).toEqual(['shippingCost']);
    expect(moneyFieldKeys(REPORTING_ENTITIES.current_stock)).toEqual([]);
  });

  it('M1-06 inventory_controller cannot open COD records, invoices or settlements; managers can', () => {
    for (const e of ['cod_records', 'invoices', 'settlements']) {
      expect(reportingEntityVisible('inventory_controller', e)).toBe(false);
      expect(reportingEntityVisible('wh_manager', e)).toBe(true);
      const v = spec({ entity: e });
      expect(() => entityDefForRole('inventory_controller', v.spec, v.entityDef)).toThrow(ForbiddenException);
      expect(entityDefForRole('finance', v.spec, v.entityDef)).toBe(v.entityDef);
    }
  });

  it('M1-06 a query naming a money field is refused; otherwise the money columns are dropped', () => {
    const named = spec({ entity: 'oms_orders', fields: ['status', 'subtotal'] });
    expect(() => entityDefForRole('inventory_controller', named.spec, named.entityDef)).toThrow(ForbiddenException);
    const summed = spec({ entity: 'oms_orders', groupBy: ['status'], aggregations: [{ fn: 'sum', field: 'subtotal', as: 'value' }] });
    expect(() => entityDefForRole('inventory_controller', summed.spec, summed.entityDef)).toThrow(ForbiddenException);
    const plain = spec({ entity: 'oms_orders' });
    const def = entityDefForRole('inventory_controller', plain.spec, plain.entityDef);
    expect(Object.keys(def.fields)).not.toContain('subtotal');
    expect(Object.keys(def.fields)).toContain('status');
    expect(entityDefForRole('super_admin', plain.spec, plain.entityDef)).toBe(plain.entityDef);
  });
});
