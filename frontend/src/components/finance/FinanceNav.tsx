import { PillSubNav } from '../PillSubNav';
import { FINANCE_NAV_ITEMS } from '../../lib/settlement-view';

function isArabicUi(): boolean {
  return (
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl')
  );
}

/** Finance tabs: the dashboard and settlements. Older finance pages redirect here. */
export function FinanceNav({ actions }: { actions?: React.ReactNode }) {
  const ar = isArabicUi();
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <PillSubNav
          ariaLabel="Financial Management navigation"
          className="mb-0"
          items={FINANCE_NAV_ITEMS.map((tab) => ({
            key: tab.key,
            label: ar ? tab.label.ar : tab.label.en,
            to: tab.to,
          }))}
        />
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
