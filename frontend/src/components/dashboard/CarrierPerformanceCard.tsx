import { useState } from 'react';
import { EmptyState, StatusPill } from '@ds5';
import type { Tone } from '@ds5';

import type { CarrierInsightKind, CarrierPerformance, CarrierPerformanceRow } from '../../api/business-dashboard';
import { sortCarrierRows, type CarrierSortKey } from '../../lib/carrier-performance';
import { moneyText } from '../../../../shared/lib/money-text';
import { formatMoney } from '../../lib/money';
import { isArabicUi, tr } from '../../lib/ui-text';

const INSIGHTS: Record<CarrierInsightKind, { label: () => string; tone: Tone }> = {
  best_success: { label: () => tr('Best success rate', 'أعلى نسبة نجاح'), tone: 'success' },
  worst_success: { label: () => tr('Worst success rate', 'أدنى نسبة نجاح'), tone: 'danger' },
  most_expensive: { label: () => tr('Most expensive', 'الأعلى تكلفة'), tone: 'warning' },
  best_value: { label: () => tr('Best value (cost per delivered)', 'أفضل قيمة (التكلفة لكل تسليم)'), tone: 'info' },
};

const usd = (v: string) => formatMoney(Number(v), 'USD');

function CostCell({ row }: { row: CarrierPerformanceRow }) {
  const cost = row.carrierCost;
  if (!cost?.averages.length) return <>—</>;
  return (
    <>
      {cost.averages.map((a) => (
        <span key={a.currency} className="ed-dash-line" dir="ltr">
          {moneyText(a.average, a.currency, isArabicUi() ? 'ar' : 'en')}
          <small> ({a.count})</small>
        </span>
      ))}
    </>
  );
}

function Meter({ value, tone }: { value: number | null; tone: Tone }) {
  return (
    <span className="ed-dash-meter">
      <span className="ed-dash-bar" data-tone={tone} aria-hidden="true">
        <i style={{ width: `${value ?? 0}%` }} />
      </span>
      <span className="ed-num">{value == null ? '—' : `${value}%`}</span>
    </span>
  );
}

export function CarrierPerformanceCard({ data, open }: {
  data: CarrierPerformance;
  /** Opens the OMS list on one status of one carrier; undefined when the user cannot open it. */
  open: (status: string, carrier: string) => (() => void) | undefined;
}) {
  const [sort, setSort] = useState<{ key: CarrierSortKey; descending: boolean }>({ key: 'delivered', descending: true });
  const hasMoney = data.rows.some((r) => r.carrierCost);
  const names = new Map(data.rows.map((r) => [r.key, r.name]));
  const columns: Array<{ key: CarrierSortKey; label: string }> = [
    { key: 'name', label: tr('Carrier', 'الناقل') },
    { key: 'delivered', label: tr('Delivered', 'تم التسليم') },
    { key: 'returned', label: tr('Returned', 'مرتجع') },
    { key: 'successRate', label: tr('Success', 'النجاح') },
    { key: 'returnRate', label: tr('Return rate', 'نسبة الإرجاع') },
    { key: 'inProgress', label: tr('In progress', 'قيد التنفيذ') },
    ...(hasMoney
      ? [
          { key: 'cost' as const, label: tr('Avg carrier cost', 'متوسط تكلفة الناقل') },
          { key: 'fee' as const, label: tr('Avg fee we charged', 'متوسط الأجرة التي تقاضيناها') },
        ]
      : []),
  ];
  const figure = (value: number, status: string, carrier: string) => {
    const onClick = open(status, carrier);
    return (
      <button type="button" className="ed-dash-link ed-num" disabled={!onClick} onClick={onClick} data-testid={`carrier-${carrier}-${status}`}>
        {value.toLocaleString('en-US')}
      </button>
    );
  };

  return (
    <section className="ed-card" data-testid="dashboard-carriers">
      <div className="ed-card-head">
        <div>
          <h2 className="ed-card-title">{tr('Carrier performance', 'أداء الناقلين')}</h2>
          <p className="ed-card-sub">
            {tr(
              'Orders created in the period. Success = delivered ÷ (delivered + returned). Sila includes its couriers.',
              'الطلبات المنشأة خلال الفترة. النجاح = المسلّم ÷ (المسلّم + المرتجع). صلة تشمل شركاتها الفرعية.',
            )}
            {hasMoney
              ? ` ${tr(
                  'Costs are per costed shipment (count in brackets); currencies are never added. Orders with no fee are left out of the fee average.',
                  'التكلفة لكل شحنة لها تكلفة (العدد بين قوسين)، ولا تُجمع العملات. الطلبات بلا أجرة لا تدخل في متوسط الأجرة.',
                )}`
              : ''}
            {data.dollarOrdersOnly ? ` ${tr('Amounts cover USD orders only.', 'المبالغ تشمل طلبات الدولار فقط.')}` : ''}
          </p>
        </div>
      </div>
      {data.rows.length ? (
        <>
          <div className="ed-card-body ed-dash-chips">
            {data.insights.map((i) => (
              <StatusPill key={i.kind} tone={INSIGHTS[i.kind].tone}>
                {INSIGHTS[i.kind].label()}: {names.get(i.key)}
              </StatusPill>
            ))}
            <small>
              {tr(
                `Compared only among carriers with at least ${data.minFinished} finished (delivered or returned) orders.`,
                `المقارنة فقط بين الشركات التي لديها ${data.minFinished} طلبات منتهية (مسلّمة أو مرتجعة) على الأقل.`,
              )}
            </small>
          </div>
          <div className="ed-table-scroll">
            <table className="ed-table">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c.key} aria-sort={sort.key === c.key ? (sort.descending ? 'descending' : 'ascending') : 'none'}>
                      <button
                        type="button"
                        className="ed-dash-sort"
                        onClick={() => setSort({ key: c.key, descending: sort.key === c.key ? !sort.descending : c.key !== 'name' })}
                      >
                        {c.label}
                        {sort.key === c.key ? <span aria-hidden="true">{sort.descending ? ' ↓' : ' ↑'}</span> : null}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sortCarrierRows(data.rows, sort.key, sort.descending).map((row) => (
                  <tr key={row.key}>
                    <td>{row.name}</td>
                    <td>{figure(row.delivered, 'delivered', row.key)}</td>
                    <td>{figure(row.returned, 'returned', row.key)}</td>
                    <td><Meter value={row.successRate} tone="success" /></td>
                    <td><Meter value={row.returnRate} tone="orange" /></td>
                    <td className="ed-num">{row.inProgress.toLocaleString('en-US')}</td>
                    {hasMoney ? (
                      <>
                        <td className="ed-num"><CostCell row={row} /></td>
                        <td className="ed-num" dir="ltr">{row.shippingFee?.average != null ? usd(row.shippingFee.average) : '—'}</td>
                      </>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <EmptyState title={tr('No carrier orders in this period', 'لا توجد طلبات مع الناقلين في هذه الفترة')} />
      )}
    </section>
  );
}
