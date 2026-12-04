import { useState } from 'react';

import type { ClientStatement } from '../../services/clientSettlementsService';

type Tab = 'overview' | 'cod' | 'fees' | 'tables' | 'summary';

const TABLE_LABEL: Record<string, [string, string]> = {
  oms: ['Online orders', 'الطلبات الإلكترونية'],
  inbound: ['Inbound orders', 'طلبات الوارد'],
  outbound: ['Outbound orders', 'طلبات الصادر'],
  subscription: ['Subscription', 'الاشتراك'],
  other: ['Other lines', 'سطور أخرى'],
};

const COLUMN_LABEL: Record<string, [string, string]> = {
  codAmount: ['COD', 'التحصيل'],
  fulfillmentFee: ['Fulfillment', 'التجهيز'],
  shippingFee: ['Shipping', 'الشحن'],
  codFee: ['COD fee', 'رسوم التحصيل'],
  subscriptionFee: ['Subscription', 'الاشتراك'],
  adjustment: ['Adjustment', 'التعديل'],
};

const num = 'px-2 py-1 text-end tabular-nums';

/**
 * FIN-0142: the client's statement (Overview, COD, Fees, By type, Summary). Same statement as the admin,
 * in the client sign (+ = Emdad owes you), with no carrier cost or margin.
 */
export function ClientStatementView({ statement, isArabic, printAll = false }: { statement: ClientStatement; isArabic: boolean; printAll?: boolean }) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [tab, setTab] = useState<Tab>('overview');
  const show = (k: Tab) => printAll || tab === k;
  const net = t('Net (+ Emdad owes you)', 'الصافي (+ إمداد تدين لك)');
  const lbl = (m: Record<string, [string, string]>, k: string) => (m[k] ? t(m[k][0], m[k][1]) : k);
  const tabs: Array<[Tab, string]> = [
    ['overview', t('Overview', 'نظرة عامة')],
    ['cod', t('COD', 'التحصيل')],
    ['fees', t('Fees', 'الرسوم')],
    ['tables', t('By type', 'حسب النوع')],
    ['summary', t('Summary', 'الملخص')],
  ];

  return (
    <div className="space-y-3" data-testid="client-statement">
      {!printAll && (
        <div className="flex flex-wrap gap-1 border-b border-slate-200" role="tablist">
          {tabs.map(([k, name]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              data-testid={`client-statement-tab-${k}`}
              className={`px-3 py-1.5 text-sm ${tab === k ? 'border-b-2 border-indigo-600 font-semibold' : 'text-slate-500'}`}
              onClick={() => setTab(k)}
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {show('overview') && (
        <table className="w-full text-sm" data-testid="client-statement-overview">
          <tbody>
            {statement.overview.byTable
              .filter((r) => r.count > 0)
              .map((r) => (
                <tr key={r.key}>
                  <td className="px-2 py-1">{lbl(TABLE_LABEL, r.key)} ({r.count})</td>
                  <td className={num}>{r.net}</td>
                </tr>
              ))}
            <tr className="border-t border-slate-200 font-semibold">
              <td className="px-2 py-1">{net}</td>
              <td className={num} data-testid="client-statement-overview-net">{statement.overview.net}</td>
            </tr>
          </tbody>
        </table>
      )}

      {show('cod') && (
        <table className="w-full text-sm" data-testid="client-statement-cod">
          <tbody>
            {statement.cod.rows.map((r) => (
              <tr key={r.id}>
                <td className="px-2 py-1">{r.description}</td>
                <td className={num}>{r.codAmount}</td>
              </tr>
            ))}
            <tr className="border-t border-slate-200 font-semibold">
              <td className="px-2 py-1">{t('COD collected', 'التحصيل')}</td>
              <td className={num}>{statement.cod.total}</td>
            </tr>
          </tbody>
        </table>
      )}

      {show('fees') && (
        <table className="w-full text-sm" data-testid="client-statement-fees">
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
                <td className={num}>{statement.fees[k]}</td>
              </tr>
            ))}
            <tr className="border-t border-slate-200 font-semibold">
              <td className="px-2 py-1">{t('Emdad charges', 'رسوم إمداد')}</td>
              <td className={num}>{statement.fees.total}</td>
            </tr>
          </tbody>
        </table>
      )}

      {show('tables') &&
        statement.tables
          .filter((tb) => tb.rows.length > 0)
          .map((tb) => (
            <section key={tb.key} data-testid={`client-statement-table-${tb.key}`}>
              <h3 className="px-2 font-semibold">{lbl(TABLE_LABEL, tb.key)}</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-slate-500">
                    <th className="px-2 py-1 text-start">{t('Line', 'السطر')}</th>
                    {tb.columns.map((c) => (
                      <th key={c} className={num}>{c === 'net' ? net : lbl(COLUMN_LABEL, c)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tb.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="px-2 py-1">
                        {r.description}
                        {r.reason && <div className="text-xs text-slate-500">{r.reason}</div>}
                      </td>
                      {tb.columns.map((c) => (
                        <td key={c} className={num}>{String(r[c as keyof typeof r] ?? '')}</td>
                      ))}
                    </tr>
                  ))}
                  <tr className="border-t border-slate-200 font-semibold">
                    <td className="px-2 py-1">{t('Total', 'الإجمالي')}</td>
                    {tb.columns.map((c) => (
                      <td key={c} className={num}>{c === 'net' ? tb.net : ''}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </section>
          ))}

      {show('summary') && (
        <table className="w-full text-sm" data-testid="client-statement-summary">
          <tbody>
            <tr>
              <td className="px-2 py-1">{t('COD collected', 'التحصيل')}</td>
              <td className={num}>{statement.summary.codCollected}</td>
            </tr>
            <tr>
              <td className="px-2 py-1">{t('− Emdad charges', '− رسوم إمداد')}</td>
              <td className={num}>{statement.summary.charges}</td>
            </tr>
            <tr>
              <td className="px-2 py-1">{t('+ Adjustments', '+ التعديلات')}</td>
              <td className={num}>{statement.summary.adjustments}</td>
            </tr>
            <tr className="border-t border-slate-200 font-semibold">
              <td className="px-2 py-1">{net}</td>
              <td className={num} data-testid="client-statement-summary-net">{statement.summary.net}</td>
            </tr>
          </tbody>
        </table>
      )}
    </div>
  );
}
