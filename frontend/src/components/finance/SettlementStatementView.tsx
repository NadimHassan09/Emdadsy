import { type ReactNode, useState } from 'react';

import { moneyText } from '../../../../shared/lib/money-text';
import type { FeesUsd, SettlementCurrency, SettlementDetail, Statement, StatementRow } from '../../api/settlements';
import { COLUMN_LABEL, FLAG_LABEL, netCaption, statementStatusLabel, TABLE_LABEL, TEXT_COLUMNS } from '../../lib/settlements';

type Tab = 'overview' | 'cod' | 'fees' | 'summary';

const cell = 'px-2 py-1 text-end tabular-nums';
const textCell = 'px-2 py-1 text-start';

/** D-172: the dollars behind the lira fees, for the people who may read them. */
export type StatementDollars = { total?: FeesUsd; charges?: string; ofLine: (id: string) => FeesUsd | undefined };
/** The dollars of one part of a settlement. None in an answer to somebody who may not read them (D-182). */
export function partDollars(s: Pick<SettlementDetail, 'lines'>, part?: SettlementDetail['parts'][number]): StatementDollars | undefined {
  if (!part?.feesUsd) return undefined;
  const byLine = new Map(s.lines.map((l) => [l.id, l.feesUsd]));
  return { total: part.feesUsd, charges: part.chargesUsd, ofLine: (id) => byLine.get(id) };
}
const FEE_OF_COLUMN: Record<string, keyof FeesUsd> = { fulfillmentFee: 'packing', shippingFee: 'shipping', codFee: 'codFee', subscriptionFee: 'subscription' };

/** Dollars read as they always did in this view; lira says that it is lira. */
const amountText = (v: string, currency: SettlementCurrency, isArabic: boolean) =>
  currency === 'USD' ? v : moneyText(v, currency, isArabic ? 'ar' : 'en');

/** The dollars under an amount in lira. */
export function InDollars({ amount }: { amount: string | undefined }) {
  return amount === undefined ? null : <div className="text-xs text-text-muted">{moneyText(amount, 'USD', 'en')}</div>;
}

/**
 * Milestone 11 (FIN-0124, FIN-0125, D-100): the statement of one settlement in tabs (Overview, COD,
 * Fees, Summary) plus one table per line type. Every tab is built from the same statement, so all of
 * them end on the same net. `printAll` shows every section at once (the printable view).
 *
 * Owner request (2026-12-07): the per-type tables (OMS, inbound, outbound, subscription, other) are always
 * shown below the tabs and replace the "By type" tab and the old mixed line table; a table appears only
 * when it has at least one line. `lineActions` adds the draft line buttons to each row (admin).
 */
export function SettlementStatementView({
  statement,
  currency = 'USD',
  dollars,
  isArabic,
  printAll = false,
  lineActions,
}: {
  statement: Statement;
  currency?: SettlementCurrency;
  dollars?: StatementDollars;
  isArabic: boolean;
  printAll?: boolean;
  lineActions?: (row: StatementRow) => ReactNode;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [tab, setTab] = useState<Tab>('overview');
  const tabs: Array<[Tab, string]> = [
    ['overview', t('Overview', 'نظرة عامة')],
    ['cod', t('COD', 'التحصيل')],
    ['fees', t('Fees', 'الرسوم')],
    ['summary', t('Summary', 'الملخص')],
  ];
  const show = (k: Tab) => printAll || tab === k;
  const money = (v: string) => amountText(v, currency, isArabic);
  const net = netCaption(statement.audience, isArabic);
  const label = (m: Record<string, { en: string; ar: string }>, k: string) => (m[k] ? t(m[k].en, m[k].ar) : k);

  return (
    <div className="space-y-3" data-testid="settlement-statement">
      {!printAll && (
        <div className="flex flex-wrap gap-1 border-b border-border-subtle" role="tablist">
          {tabs.map(([k, name]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              data-testid={`statement-tab-${k}`}
              className={`px-3 py-1.5 text-sm ${tab === k ? 'border-b-2 border-brand-600 font-semibold' : 'text-text-muted'}`}
              onClick={() => setTab(k)}
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {!statement.reconciles && (
        <div className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-200" data-testid="statement-mismatch">
          {t('The views of this settlement do not add up to the same net. Do not issue it.', 'أقسام التسوية لا تعطي نفس الصافي. لا تصدرها.')}
        </div>
      )}

      {show('overview') && (
        <section data-testid="statement-overview">
          {printAll && <h3 className="font-semibold">{t('Overview', 'نظرة عامة')}</h3>}
          <table className="w-full text-sm">
            <thead>
              <tr className="text-text-muted">
                <th className="px-2 py-1 text-start">{t('Table', 'الجدول')}</th>
                <th className={cell}>{t('Lines', 'السطور')}</th>
                <th className={cell}>{net}</th>
              </tr>
            </thead>
            <tbody>
              {statement.overview.byTable
                .filter((r) => r.count > 0)
                .map((r) => (
                  <tr key={r.key}>
                    <td className="px-2 py-1">{label(TABLE_LABEL, r.key)}</td>
                    <td className={cell}>{r.count}</td>
                    <td className={cell}>{money(r.net)}</td>
                  </tr>
                ))}
              <tr className="border-t border-border-subtle font-semibold">
                <td className="px-2 py-1">{t('Total', 'الإجمالي')}</td>
                <td className={cell}>{statement.overview.lineCount}</td>
                <td className={cell} data-testid="statement-overview-net">{money(statement.overview.net)}</td>
              </tr>
            </tbody>
          </table>
        </section>
      )}

      {show('cod') && (
        <section data-testid="statement-cod">
          {printAll && <h3 className="font-semibold">{t('COD', 'التحصيل')}</h3>}
          <table className="w-full text-sm">
            <thead>
              <tr className="text-text-muted">
                <th className="px-2 py-1 text-start">{t('Line', 'السطر')}</th>
                <th className={cell}>{t('COD', 'التحصيل')}</th>
                <th className={cell}>{t('COD fee', 'رسوم التحصيل')}</th>
              </tr>
            </thead>
            <tbody>
              {statement.cod.rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-2 py-1">{r.description}</td>
                  <td className={cell}>{money(r.codAmount)}</td>
                  <td className={cell}>{money(r.codFee)}</td>
                </tr>
              ))}
              <tr className="border-t border-border-subtle font-semibold">
                <td className="px-2 py-1">{t('Total COD collected', 'إجمالي التحصيل')}</td>
                <td className={cell} data-testid="statement-cod-total">{money(statement.cod.total)}</td>
                <td className={cell}>{money(statement.cod.codFeeTotal)}</td>
              </tr>
            </tbody>
          </table>
        </section>
      )}

      {show('fees') && (
        <section data-testid="statement-fees">
          {printAll && <h3 className="font-semibold">{t('Fees', 'الرسوم')}</h3>}
          <table className="w-full text-sm">
            <tbody>
              {(
                [
                  ['fulfillment', t('Fulfillment', 'التجهيز')],
                  ['shipping', t('Shipping', 'الشحن')],
                  ['codFee', t('COD fee', 'رسوم التحصيل')],
                  ['subscription', t('Subscription', 'الاشتراك')],
                ] as const
              ).map(([k, name]) => (
                <tr key={k}>
                  <td className="px-2 py-1">{name}</td>
                  <td className={cell}>
                    {money(statement.fees[k])}
                    <InDollars amount={dollars?.total?.[k === 'fulfillment' ? 'packing' : k]} />
                  </td>
                </tr>
              ))}
              <tr className="border-t border-border-subtle font-semibold">
                <td className="px-2 py-1">{t('Emdad charges', 'رسوم إمداد')}</td>
                <td className={cell} data-testid="statement-fees-total">
                  {money(statement.fees.total)}
                  <InDollars amount={dollars?.charges} />
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      )}

      {show('summary') && (
        <section data-testid="statement-summary">
          {printAll && <h3 className="font-semibold">{t('Summary', 'الملخص')}</h3>}
          <table className="w-full text-sm">
            <tbody>
              <tr>
                <td className="px-2 py-1">{t('COD collected', 'التحصيل')}</td>
                <td className={cell}>{money(statement.summary.codCollected)}</td>
              </tr>
              <tr>
                <td className="px-2 py-1">{t('− Emdad charges', '− رسوم إمداد')}</td>
                <td className={cell} data-testid="statement-summary-charges">
                  {money(statement.summary.charges)}
                  <InDollars amount={dollars?.charges} />
                </td>
              </tr>
              <tr>
                <td className="px-2 py-1">{t('+ Adjustments', '+ التعديلات')}</td>
                <td className={cell}>{money(statement.summary.adjustments)}</td>
              </tr>
              <tr className="border-t border-border-subtle font-semibold">
                <td className="px-2 py-1">{net}</td>
                <td className={cell} data-testid="statement-summary-net">{money(statement.summary.net)}</td>
              </tr>
            </tbody>
          </table>
        </section>
      )}
      {statement.tables
          .filter((tb) => tb.rows.length > 0)
          .map((tb) => (
            <section key={tb.key} data-testid={`statement-table-${tb.key}`}>
              <h3 className="px-2 pt-2 font-semibold">{label(TABLE_LABEL, tb.key)}</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-text-muted">
                    <th className="px-2 py-1 text-start">{t('Line', 'السطر')}</th>
                    {tb.columns.map((c) => (
                      <th key={c} className={TEXT_COLUMNS.has(c) ? textCell : cell}>
                        {c === 'net' ? net : label(COLUMN_LABEL, c)}
                      </th>
                    ))}
                    {lineActions && !printAll ? <th className="px-2 py-1" /> : null}
                  </tr>
                </thead>
                <tbody>
                  {tb.rows.map((r) => (
                    <StatementTableRow
                      key={r.id}
                      row={r}
                      currency={currency}
                      dollars={dollars?.ofLine(r.id)}
                      table={tb.key}
                      columns={tb.columns}
                      isArabic={isArabic}
                      actions={lineActions && !printAll ? lineActions(r) : undefined}
                    />
                  ))}
                  <tr className="border-t border-border-subtle font-semibold">
                    <td className="px-2 py-1">{t('Table total', 'إجمالي الجدول')}</td>
                    {tb.columns.map((c) => (
                      <td key={c} className={cell}>
                        {c === 'net' ? money(tb.net) : ''}
                      </td>
                    ))}
                    {lineActions && !printAll ? <td /> : null}
                  </tr>
                </tbody>
              </table>
            </section>
          ))}

    </div>
  );
}

function StatementTableRow({
  row,
  currency,
  dollars,
  table,
  columns,
  isArabic,
  actions,
}: {
  row: StatementRow;
  currency: SettlementCurrency;
  dollars?: FeesUsd;
  table: string;
  columns: string[];
  isArabic: boolean;
  actions?: ReactNode;
}) {
  const flags = row.flags ?? [];
  const flagged = (c: string) =>
    (c === 'margin' && flags.includes('negative_margin')) ||
    (c === 'carrierCost' && flags.includes('missing_carrier_cost')) ||
    (flags.includes('zero_fee') && (c === 'fulfillmentFee' || c === 'shippingFee' || c === 'subscriptionFee') && Number(row[c as keyof StatementRow]) === 0);
  return (
    <tr className={flags.length ? 'bg-amber-50 dark:bg-amber-900/30' : undefined} data-testid={flags.length ? 'statement-row-flagged' : 'statement-row'}>
      <td className="px-2 py-1">
        <div>{row.description}</div>
        {row.reason && <div className="text-xs text-text-muted">{row.reason}</div>}
        {flags.length > 0 && (
          <div className="flex flex-wrap gap-1 text-xs text-amber-800 dark:text-amber-200" data-testid="statement-row-flags">
            {flags.map((f) => (
              <span key={f} className="rounded bg-amber-100 px-1 dark:bg-amber-800/60">
                {isArabic ? FLAG_LABEL[f]?.ar ?? f : FLAG_LABEL[f]?.en ?? f}
              </span>
            ))}
          </div>
        )}
      </td>
      {columns.map((c) => {
        const v = row[c as keyof StatementRow];
        if (c === 'orderStatus') {
          return (
            <td key={c} className={textCell} data-testid="statement-row-status">
              {statementStatusLabel(table, row.orderStatus, isArabic)}
            </td>
          );
        }
        if (TEXT_COLUMNS.has(c)) {
          return (
            <td key={c} className={textCell}>
              {v == null || v === '' ? '—' : String(v)}
            </td>
          );
        }
        return (
          <td
            key={c}
            className={`${cell} ${flagged(c) ? 'font-semibold text-amber-800 dark:text-amber-300' : ''}`}
            data-testid={c === 'net' ? 'settlement-line-net' : undefined}
          >
            {v == null ? '—' : (c === 'carrierCost' || c === 'margin') && currency !== 'USD' ? moneyText(String(v), 'USD', 'en') : amountText(String(v), currency, isArabic)}
            <InDollars amount={dollars?.[FEE_OF_COLUMN[c]]} />
          </td>
        );
      })}
      {actions !== undefined ? <td className="px-2 py-1">{actions}</td> : null}
    </tr>
  );
}
