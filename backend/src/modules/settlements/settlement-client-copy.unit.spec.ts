/** The client copy staff print must never carry carrier data. */
import { Prisma } from '@prisma/client';

import { buildClientCopy } from './settlement-client-copy';

const d = (v: string) => new Prisma.Decimal(v);

const line = {
  id: 'l1',
  lineType: 'oms_order',
  sourceType: 'oms_order',
  sourceId: 's1',
  description: 'OMS-2026-00001',
  occurredAt: new Date('2026-12-01'),
  codAmount: d('50'),
  fulfillmentFee: d('2'),
  shippingFee: d('5'),
  codFee: d('1'),
  subscriptionFee: d('0'),
  adjustment: d('0'),
  carrierCost: d('3.33'),
  net: d('42'),
  ruleSnapshot: { carrier: 'Secret Carrier' },
  reason: null,
  removedAt: null,
};

describe('buildClientCopy', () => {
  const copy = buildClientCopy({
    id: 'x',
    number: 'STL-2026-00001',
    status: 'issued',
    periodFrom: null,
    periodTo: null,
    paymentReference: null,
    net: d('42'),
    company: { id: 'c1', name: 'Client' },
    lines: [line as never],
  });

  it('has no carrier cost, margin or rule snapshot anywhere', () => {
    const text = JSON.stringify(copy);
    expect(text).not.toMatch(/carrier|margin|ruleSnapshot|3\.33/i);
  });

  it('is in the client sign', () => {
    expect(copy.statement!.audience).toBe('client');
    expect(copy.net).toBe(copy.statement!.summary.net);
  });
});
