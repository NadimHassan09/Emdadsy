import { NavLink, Outlet } from 'react-router-dom';

import { useAuth } from '../../auth/AuthContext';
import { AdminListPageShell } from '../../components/AdminListPageShell';
import { useDefaultWarehouseId } from '../../hooks/useDefaultWarehouse';
import { canManageAiApiKeys } from '../../lib/m1-09-ai-reports-helpers';

function useIsArabic(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.localStorage.getItem('wms-ui-language') === 'AR' ||
    document.documentElement.dir === 'rtl'
  );
}

export function ReportsLayout() {
  const isArabic = useIsArabic();
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const { user } = useAuth();
  const { warehouseId } = useDefaultWarehouseId();
  const showApiKeys = canManageAiApiKeys(user?.role);

  return (
    <AdminListPageShell
      icon="fa-chart-line"
      title={t('Reports', 'التقارير')}
      subtitle={t(
        'AI-powered operational, inventory, and financial reporting.',
        'تقارير تشغيلية ومخزنية ومالية مدعومة بالذكاء الاصطناعي.',
      )}
      isArabic={isArabic}
      showSectionNav={false}
    >
      <nav
        aria-label={t('Reports navigation', 'تنقل قسم التقارير')}
        className="flex flex-wrap gap-1"
      >
        <NavLink
          to="/reports"
          end
          className={({ isActive }) =>
            `inline-flex items-center rounded-full px-4 py-2 text-sm font-medium transition-colors ${
              isActive
                ? 'bg-surface-sunken text-text-strong'
                : 'text-text-muted hover:bg-surface-hover hover:text-text-strong'
            }`
          }
        >
          <i className="fa-solid fa-file-chart-column me-2 text-xs" aria-hidden="true" />
          {t('Reports', 'التقارير')}
        </NavLink>

        {showApiKeys ? (
          <NavLink
            to="/reports/api-keys"
            className={({ isActive }) =>
              `inline-flex items-center rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-surface-sunken text-text-strong'
                  : 'text-text-muted hover:bg-surface-hover hover:text-text-strong'
              }`
            }
          >
            <i className="fa-solid fa-key me-2 text-xs" aria-hidden="true" />
            {t('API Keys', 'مفاتيح API')}
          </NavLink>
        ) : null}
      </nav>

      <Outlet context={{ isArabic, warehouseId }} />
    </AdminListPageShell>
  );
}
