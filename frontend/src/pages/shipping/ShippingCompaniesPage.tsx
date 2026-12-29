import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { PillTabs } from '@ds5';

import { useAuth } from '../../auth/AuthContext';
import { CarrierApisPanel } from '../../components/shipping/CarrierApisPanel';
import { ExchangeRatePanel } from '../../components/shipping/ExchangeRatePanel';
import { PickupAddressPanel } from '../../components/shipping/PickupAddressPanel';
import { defaultHomePath } from '../../lib/rbac';
import { useWmsTranslation } from '../../lib/ui-i18n';

/** The three parts of the page. Each one loads its own data, and only while it is open. */
const TABS = [
  { value: 'carriers', label: ['Carrier APIs', 'ربط الناقلين'] },
  { value: 'pickup', label: ['Pickup address', 'عنوان الاستلام'] },
  { value: 'rate', label: ['Exchange rate', 'سعر الصرف'] },
] as const satisfies ReadonlyArray<{ value: string; label: readonly [string, string] }>;

function canAccessShippingAdmin(role: string | undefined): boolean {
  return role === 'super_admin' || role === 'wh_manager';
}

export function ShippingCompaniesPage() {
  const { user } = useAuth();
  const { t } = useWmsTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const isSuperAdmin = user?.role === 'super_admin';

  if (!canAccessShippingAdmin(user?.role)) {
    return <Navigate to={defaultHomePath(user?.role)} replace />;
  }

  // The open part is in the address: a reload keeps it, and "back" goes to the one before.
  const open = TABS.find((tab) => tab.value === searchParams.get('tab'))?.value ?? 'carriers';
  const show = (value: string) => {
    if (value === open) return;
    const next = new URLSearchParams(searchParams);
    next.set('tab', value);
    setSearchParams(next);
  };

  return (
    <div className="space-y-4 animate-enter">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillTabs
          label={t(['Carrier settings', 'إعدادات الناقلين'])}
          mode="tabs"
          value={open}
          onChange={show}
          items={TABS.map((tab) => ({ value: tab.value, label: t([tab.label[0], tab.label[1]]) }))}
        />
        {isSuperAdmin ? (
          <Link to="/shipping/fee-rates" className="text-sm font-medium text-brand-700 hover:underline">
            {t(['Shipping Fee Rate', 'أسعار الشحن للعملاء'])}
          </Link>
        ) : null}
      </div>

      {open === 'carriers' ? <CarrierApisPanel canMutate canAllowLira={isSuperAdmin} /> : null}
      {open === 'pickup' ? <PickupAddressPanel canEdit={isSuperAdmin} /> : null}
      {open === 'rate' ? <ExchangeRatePanel canEdit={isSuperAdmin} /> : null}
    </div>
  );
}
