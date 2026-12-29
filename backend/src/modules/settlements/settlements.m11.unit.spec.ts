import { Prisma } from '@prisma/client';

import { buildDashboard, notifyClient, type OpenRow, SETTLEMENT_NOTIFICATION_TYPES } from './settlement-dashboard';
import { buildSettlementExport, settlementExportColumns, settlementExportRows, settlementExportSummary } from './settlement-export';
import { buildStatement, lineFlags, StatementLineInput, tableOf } from './settlement-statement';

const D = (v: string | number) => new Prisma.Decimal(v);

let seq = 0;
function line(over: Partial<StatementLineInput> = {}): StatementLineInput {
  seq += 1;
  return {
    id: `l-${seq}`,
    lineType: 'oms_order',
    sourceType: 'oms_order',
    sourceId: `o-${seq}`,
    description: `Order ${seq}`,
    occurredAt: new Date('2026-11-01T00:00:00Z'),
    codAmount: D(10),
    fulfillmentFee: D(1),
    shippingFee: D(3),
    codFee: D(1),
    subscriptionFee: D(0),
    adjustment: D(0),
    carrierCost: D(2),
    net: D(5),
    reason: null,
    correctsLineId: null,
    removedAt: null,
    ...over,
  };
}

/** A settlement with one line in every table and a removed line that must not count. */
function mixed(): StatementLineInput[] {
  return [
    line(),
    line({ codAmount: D('25.50'), net: D('20.50') }),
    line({ lineType: 'inbound_order', sourceType: 'inbound_order', codAmount: D(0), shippingFee: D(0), codFee: D(0), carrierCost: null, fulfillmentFee: D(4), net: D(-4) }),
    line({ lineType: 'outbound_order', sourceType: 'outbound_order', codAmount: D(0), codFee: D(0), fulfillmentFee: D(2), shippingFee: D(3), carrierCost: D(4), net: D(-5) }),
    line({ lineType: 'subscription_cycle', sourceType: null, codAmount: D(0), fulfillmentFee: D(0), shippingFee: D(0), codFee: D(0), carrierCost: null, subscriptionFee: D(30), net: D(-30) }),
    line({ lineType: 'custom', sourceType: null, codAmount: D(0), fulfillmentFee: D(0), shippingFee: D(0), codFee: D(0), carrierCost: null, adjustment: D('12.25'), net: D('12.25'), reason: 'lost parcel' }),
    line({ net: D(99), codAmount: D(104), removedAt: new Date() }),
  ];
}

describe('FIN-0125 FIN-0126 statement views (D-100)', () => {
  it('FIN-0125 summary, overview and lines all reconcile to the same net', () => {
    const st = buildStatement(mixed(), 'admin');
    expect(st.reconciles).toBe(true);
    // COD 35.50 − charges (fees 3+1+... ) + 12.25 = net of the active lines: 5 + 20.5 − 4 − 5 − 30 + 12.25 = −1.25
    expect(st.summary.net).toBe('1.25');
    expect(st.overview.net).toBe(st.summary.net);
    expect(st.overview.lineCount).toBe(6);
    expect(st.cod.total).toBe('35.50');
    expect(st.summary.codCollected).toBe(st.cod.total);
    expect(st.fees.total).toBe(st.summary.charges);
    const tableSum = st.tables.reduce((s, t) => s.plus(t.net), D(0));
    expect(tableSum.toFixed(2)).toBe(st.summary.net);
  });

  it('FIN-0142 the client sees the same net with the opposite sign', () => {
    const admin = buildStatement(mixed(), 'admin');
    const client = buildStatement(mixed(), 'client');
    expect(client.reconciles).toBe(true);
    expect(D(client.summary.net).plus(admin.summary.net).isZero()).toBe(true);
    expect(client.summary.whoOwes).toBe(admin.summary.whoOwes);
    expect(client.summary.codCollected).toBe(admin.summary.codCollected);
    expect(client.summary.charges).toBe(admin.summary.charges);
  });

  it('FIN-0126 each line goes into its own table with only that table columns', () => {
    const st = buildStatement(mixed(), 'admin');
    const by = Object.fromEntries(st.tables.map((t) => [t.key, t]));
    expect(by.oms.rows).toHaveLength(2);
    expect(by.inbound.rows).toHaveLength(1);
    expect(by.outbound.rows).toHaveLength(1);
    expect(by.subscription.rows).toHaveLength(1);
    expect(by.other.rows).toHaveLength(1);
    // Owner request (2026-12-07): products and order status added; still no COD or shipping on inbound.
    expect(by.inbound.columns).toEqual(['products', 'fulfillmentFee', 'orderStatus', 'net']);
    expect(by.inbound.columns).not.toContain('codAmount');
    expect(by.inbound.columns).not.toContain('shippingFee');
    expect(by.oms.columns).toContain('carrierCost');
    expect(tableOf('correction')).toBe('other');
  });
});

describe('FIN-0127 carrier cost, margin and flags (admin only)', () => {
  it('FIN-0127 the admin sees carrier cost and margin; the client never does', () => {
    const admin = buildStatement([line({ shippingFee: D(3), carrierCost: D('2.25') })], 'admin');
    const row = admin.tables[0].rows[0] as { carrierCost: string; margin: string };
    expect(row.carrierCost).toBe('2.25');
    expect(row.margin).toBe('0.75');
    const client = buildStatement([line()], 'client');
    const crow = client.tables[0].rows[0] as Record<string, unknown>;
    expect('carrierCost' in crow).toBe(false);
    expect('margin' in crow).toBe(false);
    expect('flags' in crow).toBe(false);
    expect(client.tables[0].columns).not.toContain('carrierCost');
    expect(JSON.stringify(client)).not.toMatch(/carrierCost|margin/);
  });

  it('FIN-0127 zero fee, missing carrier cost, negative margin and source change are flagged', () => {
    expect(lineFlags(line())).toEqual([]);
    expect(lineFlags(line({ fulfillmentFee: D(0) }))).toContain('zero_fee');
    expect(lineFlags(line({ carrierCost: null }))).toContain('missing_carrier_cost');
    expect(lineFlags(line({ shippingFee: D(2), carrierCost: D(3) }))).toContain('negative_margin');
    expect(lineFlags(line({ sourceChangedAt: new Date() }))).toContain('source_changed');
    expect(lineFlags(line({ lineType: 'custom', fulfillmentFee: D(0), shippingFee: D(0), carrierCost: null }))).toEqual([]);
  });
});

describe('FIN-0218 settlement export (D-101)', () => {
  it('FIN-0218 the client export has no carrier cost or margin; the admin export does', () => {
    const adminCols = settlementExportColumns('admin').map((c) => c.key);
    const clientCols = settlementExportColumns('client').map((c) => c.key);
    expect(adminCols).toEqual(expect.arrayContaining(['carrierCost', 'margin']));
    expect(clientCols).not.toContain('carrierCost');
    expect(clientCols).not.toContain('margin');
    const rows = settlementExportRows(buildStatement(mixed(), 'client'));
    expect(rows.every((r) => !('carrierCost' in r) && !('margin' in r))).toBe(true);
  });

  it('FIN-0218 the export rows and summary equal the statement net', async () => {
    const meta = { number: 'STL-2026-00001', status: 'issued', companyName: 'Acme', periodFrom: null, periodTo: null, paymentReference: null };
    for (const audience of ['admin', 'client'] as const) {
      const st = buildStatement(mixed(), audience);
      const rows = settlementExportRows(st);
      expect(rows).toHaveLength(6);
      const sum = rows.reduce((s, r) => s.plus(r.net as number), D(0));
      expect(sum.toFixed(2)).toBe(st.summary.net);
      const summary = settlementExportSummary(meta, st);
      expect(summary.find((x) => x.label === 'Net')?.value).toBe(st.summary.net);
    }
    const csv = await buildSettlementExport('csv', meta, buildStatement(mixed(), 'client'));
    expect(csv.filename).toMatch(/^settlement-STL-2026-00001-.*\.csv$/);
    expect(String(csv.body)).not.toMatch(/Carrier cost|Margin/);
    const xlsx = await buildSettlementExport('xlsx', meta, buildStatement(mixed(), 'admin'));
    expect(xlsx.contentType).toContain('spreadsheetml');
    expect(xlsx.rowCount).toBe(6);
  });
});

const n = (v: number) => BigInt(v);
const dollars = (amount: string, count: number) => ({ count, byCurrency: [{ currency: 'USD', amount, count }] });
/** The rows the database gives for one status: one per currency, and one (currency null) that counts each settlement once. */
function open(status: string, settlements: number, by: Record<string, Partial<OpenRow>>, once: Partial<OpenRow> = by.USD ?? {}): OpenRow[] {
  const none = { n: n(settlements), n_client: n(0), n_emdad: n(0), owes_client: null, owes_emdad: null, subscription: null, adjustments: null };
  const counts = { n_client: once.n_client ?? n(0), n_emdad: once.n_emdad ?? n(0) };
  return [...Object.entries(by).map(([currency, r]) => ({ ...none, ...r, status, currency })), { ...none, ...counts, status, currency: null }];
}

describe('FIN-0121 finance dashboard (D-102)', () => {
  it('FIN-0121 every figure comes from its own bucket; no carried-forward amount exists', () => {
    const d = buildDashboard(
      [
        { bucket: 'available', currency: 'USD', n: n(2), amount: D(30) },
        { bucket: 'on_open', currency: 'USD', n: n(1), amount: D(10) },
        { bucket: 'pending', currency: 'USD', n: n(4), amount: D(50) },
      ],
      [
        ...open('issued', 3, { USD: { n_client: n(2), n_emdad: n(1), owes_client: D(40), owes_emdad: D(15), subscription: D(30), adjustments: D(5) } }),
        ...open('draft', 1, { USD: { n_emdad: n(1), owes_emdad: D(2), subscription: D(10) } }),
      ],
      [],
    );
    expect(d.availableUnsettledCod).toEqual(dollars('30.00', 2));
    expect(d.codOnOpenSettlements).toEqual(dollars('10.00', 1));
    expect(d.pendingCod).toEqual(dollars('50.00', 4));
    expect(d.emdadOwesClients).toEqual(dollars('40.00', 2));
    expect(d.clientsOweEmdad).toEqual(dollars('15.00', 1));
    expect(d.unsettledSubscriptions.byCurrency).toEqual([{ currency: 'USD', amount: '40.00' }]);
    expect(d.openAdjustments.byCurrency).toEqual([{ currency: 'USD', amount: '5.00' }]);
    expect(d.carriedForward).toBeNull();
    expect(d.drafts).toBe(1);
    expect(d.issued).toBe(3);
  });

  it('FIN-0121 an empty system shows zeros', () => {
    const d = buildDashboard([], [], []);
    expect(d.availableUnsettledCod).toEqual(dollars('0.00', 0));
    expect(d.emdadOwesClients.count).toBe(0);
    expect(d.unsettledSubscriptions.byCurrency).toEqual([{ currency: 'USD', amount: '0.00' }]);
    expect(d.open).toEqual([]);
  });

  it('B9 1: one settlement with both currencies: two amounts, SYP first, and one settlement', () => {
    const d = buildDashboard([], open('issued', 1, { USD: { n_client: n(1), owes_client: D(85) }, SYP_NEW: { n_client: n(1), owes_client: D(2480) } }, { n_client: n(1) }), []);
    expect(d.emdadOwesClients).toEqual({ count: 1, byCurrency: [{ currency: 'SYP_NEW', amount: '2480', count: 1 }, { currency: 'USD', amount: '85.00', count: 1 }] });
    expect(d.clientsOweEmdad).toEqual(dollars('0.00', 0));
    expect(d.issued).toBe(1);
    expect(JSON.stringify(d)).not.toContain('2565');
  });

  it('B9 2: a shop owes 200 lira and another is owed 300: two figures, never the difference', () => {
    const d = buildDashboard([], open('issued', 2, { SYP_NEW: { n_client: n(1), n_emdad: n(1), owes_client: D(300), owes_emdad: D(200) } }, { n_client: n(1), n_emdad: n(1) }), []);
    expect(d.emdadOwesClients.byCurrency).toEqual([{ currency: 'SYP_NEW', amount: '300', count: 1 }]);
    expect(d.clientsOweEmdad.byCurrency).toEqual([{ currency: 'SYP_NEW', amount: '200', count: 1 }]);
  });

  it('B9 4: COD saved with the old code SYP is its own amount, after the others', () => {
    const cod = (currency: string, amount: number) => ({ bucket: 'available', currency, n: n(1), amount: D(amount) });
    const d = buildDashboard([cod('SYP', 7000), cod('USD', 5), cod('SYP_NEW', 3000)], [], []);
    expect(d.availableUnsettledCod).toEqual({
      count: 3,
      byCurrency: [{ currency: 'SYP_NEW', amount: '3000', count: 1 }, { currency: 'USD', amount: '5.00', count: 1 }, { currency: 'SYP', amount: '7000.00', count: 1 }],
    });
  });

  it('B9: subscriptions and adjustments of drafts and issued settlements, per currency', () => {
    const d = buildDashboard(
      [],
      [
        ...open('issued', 1, { SYP_NEW: { subscription: D(7500), adjustments: D(-500) }, USD: { subscription: D(10) } }),
        ...open('draft', 1, { SYP_NEW: { subscription: D(1500) }, USD: { adjustments: D(5) } }),
      ],
      [],
    );
    expect(d.unsettledSubscriptions.byCurrency).toEqual([{ currency: 'SYP_NEW', amount: '9000' }, { currency: 'USD', amount: '10.00' }]);
    expect(d.openAdjustments.byCurrency).toEqual([{ currency: 'SYP_NEW', amount: '-500' }, { currency: 'USD', amount: '5.00' }]);
  });
});

describe('FIN-0141 Q-36 settlement notifications (D-104)', () => {
  it('FIN-0141 Q-36 the notification states the result in the client sign and links to the settlement', async () => {
    const created: Array<Record<string, unknown>> = [];
    const tx = { notification: { create: async ({ data }: { data: Record<string, unknown> }) => created.push(data) } } as never;
    const s = { id: 's-1', companyId: 'c-1', number: 'STL-2026-00007' };
    await notifyClient(tx, s, 'issued', D('12.50'));
    await notifyClient(tx, s, 'settled', D(-8), 'TRX-1');
    expect(created[0]).toMatchObject({ companyId: 'c-1', type: SETTLEMENT_NOTIFICATION_TYPES.issued, referenceType: 'settlement', referenceId: 's-1' });
    expect(String(created[0].body)).toContain('Emdad owes you $12.50');
    expect(created[1]).toMatchObject({ type: SETTLEMENT_NOTIFICATION_TYPES.settled });
    expect(String(created[1].body)).toContain('you owe Emdad $8.00');
    expect(String(created[1].body)).toContain('TRX-1');
  });
});
