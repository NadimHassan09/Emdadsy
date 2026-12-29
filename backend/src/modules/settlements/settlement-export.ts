/**
 * FIN-0218 (Q-35, D-101): settlement export. One Excel (or CSV) per settlement: a summary block with
 * the same totals as the screen (built from the same statement), then every active line with its
 * table, amounts and net in the audience's sign. The client export never has carrier cost or margin.
 * D-180: with lira on the settlement a column names the currency of each line, lira first, and each currency has its
 * own block of totals. A settlement in dollars alone gives the file it always gave.
 */
import { currencyText, outsideCode } from '../../common/money/order-currency';
import type { ExcelExportColumn, ExcelSummaryBlock, ExcelSummaryStat } from '../../common/utils/excel-export.util';
import { buildTabularExport, type TabularExportFormat } from '../../common/utils/tabular-export.util';
import type { Audience, Statement, StatementPart } from './settlement-statement';

const TABLE_LABEL: Record<string, string> = {
  oms: 'OMS',
  inbound: 'Inbound',
  outbound: 'Outbound',
  subscription: 'Subscription',
  other: 'Other',
};

const WHO: Record<string, Record<Audience, string>> = {
  emdad_owes_client: { admin: 'Emdad owes the client', client: 'Emdad owes you' },
  client_owes_emdad: { admin: 'The client owes Emdad', client: 'You owe Emdad' },
  even: { admin: 'Nothing owed', client: 'Nothing owed' },
};

export function settlementExportColumns(audience: Audience): ExcelExportColumn[] {
  const cols: ExcelExportColumn[] = [
    { header: 'Table', key: 'table', width: 12 },
    { header: 'Line', key: 'description', width: 40 },
    { header: 'COD', key: 'codAmount', width: 12 },
    { header: 'Fulfillment', key: 'fulfillmentFee', width: 12 },
    { header: 'Shipping', key: 'shippingFee', width: 12 },
    { header: 'COD fee', key: 'codFee', width: 12 },
    { header: 'Subscription', key: 'subscriptionFee', width: 12 },
    { header: 'Adjustment', key: 'adjustment', width: 12 },
    { header: audience === 'admin' ? 'Net (+ client owes Emdad)' : 'Net (+ Emdad owes you)', key: 'net', width: 16 },
    { header: 'Reason', key: 'reason', width: 30 },
    // Owner request (2026-12-07): what the client's own invoice sheet shows on a line. Added at the end
    // so every earlier column keeps its position for anyone reading the export by column.
    { header: 'Recipient', key: 'recipient', width: 22 },
    { header: 'Products', key: 'products', width: 36 },
    { header: 'Order status', key: 'orderStatus', width: 16 },
  ];
  if (audience === 'admin') {
    cols.splice(5, 0, { header: 'Carrier cost', key: 'carrierCost', width: 12 }, { header: 'Margin', key: 'margin', width: 12 });
  }
  return cols;
}

export function settlementExportRows(statement: Statement): Array<Record<string, unknown>> {
  return statement.tables.flatMap((t) =>
    t.rows.map((r) => {
      const row: Record<string, unknown> = {
        table: TABLE_LABEL[t.key] ?? t.key,
        description: r.description,
        recipient: r.recipient ?? '',
        products: r.products ?? '',
        orderStatus: r.orderStatus ?? '',
        codAmount: Number(r.codAmount),
        fulfillmentFee: Number(r.fulfillmentFee),
        shippingFee: Number(r.shippingFee),
        codFee: Number(r.codFee),
        subscriptionFee: Number(r.subscriptionFee),
        adjustment: Number(r.adjustment),
        net: Number(r.net),
        reason: r.reason ?? '',
      };
      if (statement.audience === 'admin' && 'carrierCost' in r) {
        row.carrierCost = r.carrierCost == null ? '' : Number(r.carrierCost);
        row.margin = r.margin == null ? '' : Number(r.margin);
      }
      return row;
    }),
  );
}

type ExportSettlement = { number: string; status: string; companyName: string; periodFrom: Date | null; periodTo: Date | null; paymentReference: string | null };

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '—');
const settlementFacts = (s: ExportSettlement): ExcelSummaryStat[] => [
  { label: 'Settlement', value: s.number },
  { label: 'Client', value: s.companyName },
  { label: 'Status', value: s.status },
  { label: 'Period', value: `${day(s.periodFrom)} to ${day(s.periodTo)}` },
];

export function settlementExportSummary(
  s: ExportSettlement,
  statement: Statement,
): ExcelSummaryStat[] {
  return [
    ...settlementFacts(s),
    { label: 'COD collected', value: statement.summary.codCollected },
    { label: 'Emdad charges', value: statement.summary.charges },
    { label: 'Adjustments', value: statement.summary.adjustments },
    { label: 'Net', value: statement.summary.net },
    { label: 'Result', value: WHO[statement.summary.whoOwes][statement.audience] },
    { label: 'Payment reference', value: s.paymentReference ?? '—' },
  ];
}

/** The totals of one currency, as numbers, so a person can go on counting with them. */
const partTotals = ({ currency, paymentReference, statement }: StatementPart): ExcelSummaryBlock => ({
  title: `Totals in ${currencyText(currency, 'en')}`,
  stats: [
    { label: 'COD collected', value: Number(statement.summary.codCollected) },
    { label: 'Emdad charges', value: Number(statement.summary.charges) },
    { label: 'Adjustments', value: Number(statement.summary.adjustments) },
    { label: 'Net', value: Number(statement.summary.net) },
    { label: 'Result', value: WHO[statement.summary.whoOwes][statement.audience] },
    { label: 'Payment reference', value: paymentReference ?? '—' },
  ],
});

/** Carrier costs are in dollars, whatever the currency of the line. */
const IN_DOLLARS: Record<string, string> = { carrierCost: 'Carrier cost (USD)', margin: 'Margin (USD)' };

export function buildSettlementExport(
  format: TabularExportFormat,
  s: ExportSettlement,
  /** One statement for dollars alone, or the parts of a settlement. */
  of: Statement | StatementPart[],
  /** D-182: false leaves the carrier cost and the margin of the lira lines empty. */
  dollars = true,
) {
  const file = { format, baseName: `settlement-${s.number}`, sheetName: 'Settlement', title: `Settlement ${s.number} · ${s.companyName}` };
  if (Array.isArray(of) && of.some((p) => p.currency !== 'USD')) {
    const columns = settlementExportColumns(of[0].statement.audience).map((c) => ({ ...c, header: IN_DOLLARS[c.key] ?? c.header }));
    return buildTabularExport({
      ...file,
      // At the end, so every other column keeps its position.
      columns: [...columns, { header: 'Currency', key: 'currency', width: 10 }],
      rows: of.flatMap((p) => settlementExportRows(p.statement).map((row) => ({
        ...row,
        ...(dollars || p.currency === 'USD' ? {} : { carrierCost: '', margin: '' }),
        currency: outsideCode(p.currency),
      }))),
      summary: settlementFacts(s),
      summaryBlocks: of.map(partTotals),
    });
  }
  const statement = Array.isArray(of) ? of[0].statement : of;
  return buildTabularExport({
    ...file,
    columns: settlementExportColumns(statement.audience),
    rows: settlementExportRows(statement),
    summary: settlementExportSummary(s, statement),
  });
}
