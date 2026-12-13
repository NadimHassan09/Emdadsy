import { outboundNeedsMeasuring } from '../../common/finance/product-measurements';
import { OutboundService } from './outbound.service';

const companyId = 'co-1';
const product = (over: Record<string, unknown>) => ({
  id: 'prod-1',
  companyId,
  sku: 'NEW-1',
  status: 'active',
  uom: 'piece',
  weightKg: null,
  lengthCm: null,
  widthCm: null,
  heightCm: null,
  volumeCbm: null,
  ...over,
});
const MEASURED = { weightKg: '1', lengthCm: '10', widthCm: '8', heightCm: '4' };

function serviceWith(products: unknown[], prismaExtra: Record<string, unknown> = {}) {
  const prisma = { product: { findMany: jest.fn().mockResolvedValue(products) }, ...prismaExtra };
  const companyAccess = { resolveWriteCompanyId: () => companyId, validateResourceOwnership: () => undefined };
  const billingAccess = { assertOperationalBilling: async () => undefined };
  const args: unknown[] = Array(12).fill({});
  args[0] = prisma;
  args[8] = companyAccess;
  args[10] = billingAccess;
  return new (OutboundService as unknown as new (...a: unknown[]) => OutboundService)(...args);
}

const dto = {
  companyId,
  destinationAddress: 'Damascus',
  requiredShipDate: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10),
  lines: [{ productId: 'prod-1', requestedQuantity: 1 }],
};

/** A transaction for gateConfirmTransaction: one order in `status`, optionally linked to an OMS order. */
function gateTx(lines: Array<Record<string, unknown>>, opts: { status?: string; linkedOms?: boolean } = {}) {
  return {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'ob-1' }]),
    outboundOrder: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'ob-1',
        companyId,
        status: opts.status ?? 'pending_approval',
        lines: lines.map((p, i) => ({ lineNumber: i + 1, productId: `p-${i}`, product: { status: 'active', ...p } })),
      }),
    },
    omsOrder: {
      findFirst: jest.fn().mockResolvedValue(opts.linkedOms ? { id: 'oms-1', status: 'processing', orderNumber: 'OMS-1' } : null),
    },
  };
}
const gate = (tx: unknown) =>
  (serviceWith([]) as unknown as { gateConfirmTransaction: (t: unknown, u: unknown, id: string) => Promise<{ kind: string }> })
    .gateConfirmTransaction(tx, { role: 'super_admin' }, 'ob-1');

describe('FIN-0011 outbound orders and unmeasured products', () => {
  it('FIN-0011 (owner 2026-12-13, D-139) a new outbound order with a product that has no weight and dimensions is ACCEPTED (held at approval instead)', async () => {
    const err = await serviceWith([product({})])
      .assertImportCreateReady({} as never, dto as never)
      .then(() => null, (e: Error) => e);
    // Later checks (stock) are not mocked here and may refuse; the measurement rule never does.
    expect(String(err?.message ?? '')).not.toMatch(/Not measured|Weight and dimensions/);
  });

  it('FIN-0011 (D-139) outbound approval holds an order with a product that is not fully measured, naming it in both languages', async () => {
    await expect(gate(gateTx([{ sku: 'A', ...MEASURED }, { sku: 'NEW-1' }]))).rejects.toThrow(/Waiting for measurements: NEW-1/);
    await expect(gate(gateTx([{ sku: 'NEW-1' }]))).rejects.toThrow(/بانتظار قياس المنتجات/);
    // Weight only is not measured: every one of weight, length, width and height is needed.
    await expect(gate(gateTx([{ sku: 'W-ONLY', weightKg: '0.5' }]))).rejects.toThrow(/W-ONLY/);
    await expect(gate(gateTx([{ sku: 'ZERO', ...MEASURED, heightCm: '0' }]))).rejects.toThrow(/ZERO/);
  });

  it('FIN-0011 (D-139) outbound approval passes once every product is measured; an OMS fulfilment order is held at OMS approval instead', async () => {
    await expect(gate(gateTx([{ sku: 'A', ...MEASURED }]))).resolves.toMatchObject({ kind: 'proceed' });
    // Created by an approved OMS order: that approval already held it (or it predates the rule); never strand it.
    await expect(gate(gateTx([{ sku: 'NEW-1' }], { linkedOms: true }))).resolves.toMatchObject({ kind: 'proceed' });
  });

  it('FIN-0011 (D-139) an outbound order before approval lists the products still to measure; after approval or from OMS it lists none', () => {
    const lines = [{ product: { sku: 'A', ...MEASURED } }, { product: { sku: 'NEW-1' } }, { product: { sku: 'NEW-1' } }];
    expect(outboundNeedsMeasuring({ status: 'pending_approval', lines })).toEqual(['NEW-1']);
    expect(outboundNeedsMeasuring({ status: 'draft', lines })).toEqual(['NEW-1']);
    expect(outboundNeedsMeasuring({ status: 'picking', lines })).toEqual([]);
    expect(outboundNeedsMeasuring({ status: 'pending_approval', lines, omsOrder: { id: 'oms-1' } })).toEqual([]);
    expect(outboundNeedsMeasuring({ status: 'pending_approval', lines: [{ product: { sku: 'A', ...MEASURED } }] })).toEqual([]);
  });
});
