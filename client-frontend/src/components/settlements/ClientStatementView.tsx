import { useState, type ReactNode } from 'react';

import { cn } from '@ds';

import { clientInboundStatusLabel } from '../../lib/client-inbound-status';
import { clientOmsCommercialStatusLabel } from '../../lib/client-oms-commercial-status';
import { clientOutboundStatusLabel } from '../../lib/client-outbound-status';
import { moneyText } from '../../../../shared/lib/money-text';
import type { ClientStatement } from '../../services/clientSettlementsService';

/** Owner 2026-12-07: no "By type" tab; the per-type tables are always shown under the tabs. */
type Tab = 'overview' | 'cod' | 'fees' | 'summary';

/** Columns that hold text (start-aligned) rather than amounts. */
const TEXT_COLUMNS: ReadonlySet<string> = new Set(['recipient', 'products', 'orderStatus']);

/** The order status on a statement line, with the portal's own labels per order type. */
export function clientStatementStatusLabel(table: string, status: string | null | undefined, isArabic: boolean): string {
  if (!status) return '—';
  if (table === 'oms') return clientOmsCommercialStatusLabel(status, isArabic);
  if (table === 'inbound') return clientInboundStatusLabel(status, isArabic);
  if (table === 'outbound') return clientOutboundStatusLabel(status, isArabic);
  return status.replace(/_/g, ' ');
}

const TABLE_LABEL: Record<string, [string, string]> = {
  oms: ['Online orders', 'الطلبات الإلكترونية'],
  inbound: ['Inbound orders', 'طلبات الوارد'],
  outbound: ['Outbound orders', 'طلبات الصادر'],
  subscription: ['Subscription', 'الاشتراك'],
  other: ['Other lines', 'سطور أخرى'],
};

const COLUMN_LABEL: Record<string, [string, string]> = {
  recipient: ['Recipient', 'المستلم'],
  products: ['Products', 'المنتج'],
  orderStatus: ['Order status', 'حالة الطلب'],
  codAmount: ['COD', 'التحصيل'],
  fulfillmentFee: ['Fulfillment', 'التجهيز'],
  shippingFee: ['Shipping', 'الشحن'],
  codFee: ['COD fee', 'رسوم التحصيل'],
  subscriptionFee: ['Subscription', 'الاشتراك'],
  adjustment: ['Adjustment', 'التعديل'],
};

/** Table recipe of the reference list page: muted head, divided rows, scrolls inside its card on a phone. */
const TABLE = 'w-full text-sm';
const HEAD = 'bg-surface-card-muted text-xs font-semibold text-text-muted';
const BODY = 'divide-y divide-border-subtle text-text-body';
const CELL = 'px-4 py-2.5';
const TOTAL_ROW = 'bg-surface-card-muted font-semibold text-text-strong';
const num = 'px-4 py-2.5 text-end tabular-nums';
const textCell = 'px-4 py-2.5 text-start';

function TableShell({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto rounded-lg border border-border-subtle">{children}</div>;
}

/**
 * FIN-0142: the client's statement (Overview, COD, Fees, Summary tabs; then one table per line type,
 * shown only when it has lines — owner 2026-12-07). Same statement as the admin,
 * in the client sign (+ = Emdad owes you), with no carrier cost or margin. `currency`: written beside every
 * amount (D-180); without it the settlement is in dollars alone and the amounts are plain numbers.
 */
export function ClientStatementView({
  statement,
  isArabic,
  printAll = false,
  currency,
}: {
  statement: ClientStatement;
  isArabic: boolean;
  printAll?: boolean;
  currency?: 'SYP' | 'USD';
}) {
  const money = (amount: string) => (currency ? moneyText(amount, currency, isArabic ? 'ar' : 'en') : amount);
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [tab, setTab] = useState<Tab>('overview');
  const show = (k: Tab) => printAll || tab === k;
  const net = t('Net (+ Emdad owes you)', 'الصافي (+ إمداد تدين لك)');
  const lbl = (m: Record<string, [string, string]>, k: string) => (m[k] ? t(m[k][0], m[k][1]) : k);
  const tabs: Array<[Tab, string]> = [
    ['overview', t('Overview', 'نظرة عامة')],
    ['cod', t('COD', 'التحصيل')],
    ['fees', t('Fees', 'الرسوم')],
    ['summary', t('Summary', 'الملخص')],
  ];

  return (
    <div className="space-y-4" data-testid="client-statement">
      {!printAll && (
        <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl bg-surface-sunken p-1" role="tablist">
          {tabs.map(([k, name]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              data-testid={`client-statement-tab-${k}`}
              className={cn(
                'whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition-colors',
                tab === k ? 'bg-surface-panel text-text-strong shadow-sm' : 'text-text-muted hover:text-text-strong',
              )}
              onClick={() => setTab(k)}
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {show('overview') && (
        <TableShell>
          <table className={TABLE} data-testid="client-statement-overview">
            <tbody className={BODY}>
              {statement.overview.byTable
                .filter((r) => r.count > 0)
                .map((r) => (
                  <tr key={r.key}>
                    <td className={CELL}>{lbl(TABLE_LABEL, r.key)} ({r.count})</td>
                    <td className={num}>{money(r.net)}</td>
                  </tr>
                ))}
              <tr className={TOTAL_ROW}>
                <td className="px-4 py-2.5">{net}</td>
                <td className={num} data-testid="client-statement-overview-net">{money(statement.overview.net)}</td>
              </tr>
            </tbody>
          </table>
        </TableShell>
      )}

      {show('cod') && (
        <TableShell>
          <table className={TABLE} data-testid="client-statement-cod">
            <tbody className={BODY}>
              {statement.cod.rows.map((r) => (
                <tr key={r.id}>
                  <td className={CELL}>{r.description}</td>
                  <td className={num}>{money(r.codAmount)}</td>
                </tr>
              ))}
              <tr className={TOTAL_ROW}>
                <td className="px-4 py-2.5">{t('COD collected', 'التحصيل')}</td>
                <td className={num}>{money(statement.cod.total)}</td>
              </tr>
            </tbody>
          </table>
        </TableShell>
      )}

      {show('fees') && (
        <TableShell>
          <table className={TABLE} data-testid="client-statement-fees">
            <tbody className={BODY}>
              {(
                [
                  ['fulfillment', t('Fulfillment', 'التجهيز')],
                  ['shipping', t('Shipping', 'الشحن')],
                  ['codFee', t('COD fee', 'رسوم التحصيل')],
                  ['subscription', t('Subscription', 'الاشتراك')],
                ] as const
              ).map(([k, name]) => (
                <tr key={k}>
                  <td className={CELL}>{name}</td>
                  <td className={num}>{money(statement.fees[k])}</td>
                </tr>
              ))}
              <tr className={TOTAL_ROW}>
                <td className="px-4 py-2.5">{t('Emdad charges', 'رسوم إمداد')}</td>
                <td className={num}>{money(statement.fees.total)}</td>
              </tr>
            </tbody>
          </table>
        </TableShell>
      )}

      {show('summary') && (
        <TableShell>
          <table className={TABLE} data-testid="client-statement-summary">
            <tbody className={BODY}>
              <tr>
                <td className={CELL}>{t('COD collected', 'التحصيل')}</td>
                <td className={num}>{money(statement.summary.codCollected)}</td>
              </tr>
              <tr>
                <td className={CELL}>{t('− Emdad charges', '− رسوم إمداد')}</td>
                <td className={num}>{money(statement.summary.charges)}</td>
              </tr>
              <tr>
                <td className={CELL}>{t('+ Adjustments', '+ التعديلات')}</td>
                <td className={num}>{money(statement.summary.adjustments)}</td>
              </tr>
              <tr className={TOTAL_ROW}>
                <td className="px-4 py-2.5">{net}</td>
                <td className={num} data-testid="client-statement-summary-net">{money(statement.summary.net)}</td>
              </tr>
            </tbody>
          </table>
        </TableShell>
      )}
      {statement.tables
          .filter((tb) => tb.rows.length > 0)
          .map((tb) => (
            <section key={tb.key} className="space-y-2" data-testid={`client-statement-table-${tb.key}`}>
              <h3 className="text-sm font-semibold text-text-strong">{lbl(TABLE_LABEL, tb.key)}</h3>
              <TableShell>
                <table className={TABLE}>
                  <thead className={HEAD}>
                    <tr>
                      <th className="px-4 py-2.5 text-start">{t('Line', 'السطر')}</th>
                      {tb.columns.map((c) => (
                        <th key={c} className={TEXT_COLUMNS.has(c) ? textCell : num}>{c === 'net' ? net : lbl(COLUMN_LABEL, c)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className={BODY}>
                    {tb.rows.map((r) => (
                      <tr key={r.id}>
                        <td className={CELL}>
                          {r.description}
                          {r.reason && <div className="text-xs text-text-muted">{r.reason}</div>}
                        </td>
                        {tb.columns.map((c) =>
                          c === 'orderStatus' ? (
                            <td key={c} className={textCell} data-testid="client-statement-row-status">
                              {clientStatementStatusLabel(tb.key, r.orderStatus, isArabic)}
                            </td>
                          ) : (
                            <td key={c} className={TEXT_COLUMNS.has(c) ? textCell : num}>
                              {TEXT_COLUMNS.has(c) ? String(r[c as keyof typeof r] ?? '—') : r[c as keyof typeof r] == null ? '' : money(String(r[c as keyof typeof r]))}
                            </td>
                          ),
                        )}
                      </tr>
                    ))}
                    <tr className={TOTAL_ROW}>
                      <td className="px-4 py-2.5">{t('Total', 'الإجمالي')}</td>
                      {tb.columns.map((c) => (
                        <td key={c} className={TEXT_COLUMNS.has(c) ? textCell : num}>{c === 'net' ? money(tb.net) : ''}</td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </TableShell>
            </section>
          ))}

    </div>
  );
}
