import { Link } from 'react-router-dom';

import type { DashboardOmsStats } from '../../api/dashboard';
import { amountTexts } from '../../lib/settlements';
import { buildOmsOrdersDrilldownUrl, buildOutForDeliveryFailedAttemptTile } from '../../lib/m1-08-dashboards';
import { dashboardLabel } from './dashboard-i18n';
import { numberFmt } from './dashboard-utils';
import { DashboardWidget, WidgetEmpty, WidgetLink } from './DashboardWidget';

export function OmsOverviewWidget({
  oms,
  companyId,
  isArabic,
}: {
  oms: DashboardOmsStats | undefined;
  companyId?: string;
  isArabic: boolean;
}) {
  const t = (s: string) => dashboardLabel(s, isArabic);
  const cid = companyId?.trim() || undefined;
  const cod = (key: 'codPendingAmount' | 'codCollectedAmount') =>
    amountTexts((oms?.byCurrency ?? []).map((r) => ({ currency: r.currency, amount: r[key] })), isArabic).join(' · ');

  const tiles = oms
    ? [
        {
          key: 'total',
          label: t('Total OMS'),
          value: oms.totalOrders,
          to: buildOmsOrdersDrilldownUrl({ companyId: cid }),
          tone: 'bg-surface-sunken text-text-strong',
        },
        {
          key: 'waiting',
          label: t('Waiting approval'),
          value: oms.waitingApproval,
          to: buildOmsOrdersDrilldownUrl({ status: 'confirmed_waiting_for_admin_approval', companyId: cid }),
          tone: 'bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300',
        },
        {
          key: 'out',
          label: t('Out for delivery'),
          value: oms.outForDelivery,
          to: buildOmsOrdersDrilldownUrl({ status: 'shipped', companyId: cid }),
          tone: 'bg-sky-50 text-sky-800 dark:bg-sky-950/30 dark:text-sky-300',
        },
        {
          key: 'outFailedAttempt',
          label: t('Out for delivery — with a failed attempt'),
          ...buildOutForDeliveryFailedAttemptTile(oms, cid),
          tone: 'bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300',
        },
        {
          key: 'delivered',
          label: t('Delivered'),
          value: oms.delivered,
          to: buildOmsOrdersDrilldownUrl({ status: 'delivered', companyId: cid }),
          tone: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
        },
        {
          key: 'returned',
          label: t('Returns'),
          value: oms.returned,
          to: buildOmsOrdersDrilldownUrl({ status: 'returned', companyId: cid }),
          tone: 'bg-rose-50 text-rose-800 dark:bg-rose-950/30 dark:text-rose-300',
        },
        {
          key: 'cancelled',
          label: t('Cancelled'),
          value: oms.cancelled,
          to: buildOmsOrdersDrilldownUrl({ status: 'cancelled', companyId: cid }),
          tone: 'bg-surface-sunken text-text-muted',
        },
      ]
    : [];

  return (
    <DashboardWidget
      title={t('OMS Overview')}
      action={<WidgetLink to="/oms/dashboard">{t('OMS Dashboard')}</WidgetLink>}
    >
      {!oms ? (
        <WidgetEmpty>{t('No open orders')}</WidgetEmpty>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-7">
            {tiles.map((tile) => (
              <Link
                key={tile.key}
                to={tile.to}
                className={`block min-w-0 rounded-[10px] px-3 py-2.5 no-underline transition-transform hover:-translate-y-0.5 ${tile.tone}`}
              >
                <p className="truncate text-[11px] font-semibold opacity-85">{tile.label}</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-text-strong">
                  {numberFmt(tile.value)}
                </p>
              </Link>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <Link to="/oms/cod" className="text-text-muted no-underline hover:text-text-strong">
                {t('COD pending')}:{' '}
                <span className="font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                  <bdi>{cod('codPendingAmount')}</bdi>
                </span>
              </Link>
              <Link to="/oms/cod" className="text-text-muted no-underline hover:text-text-strong">
                {t('COD collected')}:{' '}
                <span className="font-semibold tabular-nums text-brand-700 dark:text-brand-400">
                  <bdi>{cod('codCollectedAmount')}</bdi>
                </span>
              </Link>
            </div>
            <Link
              to={buildOmsOrdersDrilldownUrl({ companyId: cid })}
              className="font-medium text-brand-700 hover:underline dark:text-brand-400"
            >
              {t('View OMS orders')}
            </Link>
          </div>
        </div>
      )}
    </DashboardWidget>
  );
}
