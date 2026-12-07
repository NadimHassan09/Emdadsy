import type { ClientPortalRole } from '../types/auth';
import { isProductionClientPortal } from './production-client-portal';

export type ClientNavGroup = 'wms' | 'oms' | null;

export type ClientNavItem = {
  label: string;
  labelAr: string;
  iconKey: string;
  to: string;
  exact?: boolean;
  group?: ClientNavGroup;
};

const NAV_CATALOG: Array<ClientNavItem & { roles: ClientPortalRole[] }> = [
  {
    label: 'Dashboard',
    labelAr: 'لوحة التحكم',
    iconKey: 'Dashboard',
    to: '/dashboard',
    exact: true,
    roles: ['client_admin', 'client_staff'],
  },
  {
    label: 'Online orders',
    labelAr: 'الطلبات الإلكترونية',
    iconKey: 'Orders',
    to: '/ecommerce-orders',
    group: 'oms',
    roles: ['client_admin', 'client_staff'],
  },
  {
    label: 'Cash on delivery',
    labelAr: 'الدفع عند الاستلام',
    iconKey: 'Billing',
    to: '/my-profits',
    group: 'oms',
    roles: ['client_admin', 'client_staff'],
  },
  {
    label: 'Returns',
    labelAr: 'المرتجعات',
    iconKey: 'Orders',
    to: '/ecommerce-orders/returns',
    group: 'oms',
    roles: ['client_admin', 'client_staff'],
  },
  {
    label: 'Inbound',
    labelAr: 'الوارد',
    iconKey: 'Orders',
    to: '/inbound-orders',
    group: 'wms',
    roles: ['client_admin', 'client_staff'],
  },
  {
    label: 'Outbound',
    labelAr: 'الصادر',
    iconKey: 'Orders',
    to: '/outbound-orders',
    group: 'wms',
    roles: ['client_admin', 'client_staff'],
  },
  {
    label: 'Inventory',
    labelAr: 'المخزون',
    iconKey: 'Products',
    to: '/products',
    group: 'wms',
    roles: ['client_admin', 'client_staff'],
  },
  {
    label: 'Sheets',
    labelAr: 'الشيتات',
    iconKey: 'Apis',
    to: '/sheets',
    roles: ['client_admin', 'client_staff'],
  },
  {
    label: 'APIs',
    labelAr: 'واجهات البرمجة',
    iconKey: 'Apis',
    to: '/apis',
    roles: ['client_admin'],
  },
  {
    label: 'Financial Account',
    labelAr: 'الحساب المالي',
    iconKey: 'Billing',
    to: '/finances',
    roles: ['client_admin', 'client_staff'],
  },
  {
    // Milestone 11 (FIN-0141): shown only while the server switch is on (see PortalLayout).
    label: 'Settlements',
    labelAr: 'التسويات',
    iconKey: 'Billing',
    to: '/settlements',
    roles: ['client_admin', 'client_staff'],
  },
  {
    label: 'Billing',
    labelAr: 'الفوترة',
    iconKey: 'Billing',
    to: '/billing',
    exact: true,
    roles: ['client_admin'],
  },
  {
    label: 'Invoices',
    labelAr: 'الفواتير',
    iconKey: 'Invoices',
    to: '/invoices',
    roles: ['client_admin'],
  },
  {
    label: 'Notifications',
    labelAr: 'الإشعارات',
    iconKey: 'Notifications',
    to: '/notifications',
    roles: ['client_admin', 'client_staff'],
  },
];

function routeGroup(pathname: string): string {
  if (pathname === '/dashboard' || pathname === '/') return 'home';
  if (
    pathname.startsWith('/inbound-orders') ||
    pathname.startsWith('/outbound-orders') ||
    pathname.startsWith('/ecommerce-orders') ||
    pathname.startsWith('/my-profits') ||
    pathname.startsWith('/cod-reports') ||
    pathname.startsWith('/returns') ||
    pathname.startsWith('/sheets')
  ) {
    return 'orders';
  }
  if (pathname.startsWith('/products')) return 'products';
  if (pathname.startsWith('/finances') || pathname.startsWith('/settlements')) return 'finances';
  if (pathname.startsWith('/billing') || pathname.startsWith('/invoices')) return 'billing';
  if (pathname.startsWith('/notifications')) return 'notifications';
  if (pathname.startsWith('/profile')) return 'profile';
  if (pathname.startsWith('/apis')) return 'apis';
  return 'other';
}

const ROUTE_GROUP_ROLES: Record<string, ClientPortalRole[]> = {
  home: ['client_admin', 'client_staff'],
  orders: ['client_admin', 'client_staff'],
  products: ['client_admin', 'client_staff'],
  finances: ['client_admin', 'client_staff'],
  billing: ['client_admin'],
  notifications: ['client_admin', 'client_staff'],
  profile: ['client_admin', 'client_staff'],
  apis: ['client_admin'],
  other: ['client_admin', 'client_staff'],
};

export function canAccessClientPath(role: ClientPortalRole | string | undefined, pathname: string): boolean {
  if (role !== 'client_admin' && role !== 'client_staff') return false;
  // Production Client Portal: keep /apis route in the app, but deny access → redirect to dashboard.
  if (isProductionClientPortal() && pathname.startsWith('/apis')) return false;
  const group = routeGroup(pathname);
  return (ROUTE_GROUP_ROLES[group] ?? ['client_admin', 'client_staff']).includes(role);
}

export function defaultClientHomePath(): string {
  return '/dashboard';
}

/** Where to send a user who opened a route their role cannot access. */
export function redirectPathForDeniedRoute(
  role: ClientPortalRole | string | undefined,
  pathname: string,
): string {
  if (role !== 'client_admin' && role !== 'client_staff') return defaultClientHomePath();
  const group = routeGroup(pathname);
  if (role === 'client_staff') {
    if (group === 'billing') return '/dashboard';
    if (group === 'apis') return '/dashboard';
  }
  return defaultClientHomePath();
}

/**
 * Sheets page hidden from the client menu (owner, 2026-12-07): the Google Sheets workflow is not
 * decided yet. The page and its route stay in the code (an existing browser test opens it
 * directly); set this to false to show it again.
 */
export const SHEETS_PAGE_HIDDEN = true;

export function clientNavForRole(role: ClientPortalRole | string | undefined): ClientNavItem[] {
  if (role !== 'client_admin' && role !== 'client_staff') return [];
  return NAV_CATALOG.filter((item) => item.roles.includes(role))
    .filter((item) => !(isProductionClientPortal() && item.to === '/apis'))
    .filter((item) => !(SHEETS_PAGE_HIDDEN && item.to === '/sheets'))
    .map(({ label, labelAr, iconKey, to, exact, group }) => ({
      label,
      labelAr,
      iconKey,
      to,
      exact,
      group: group ?? null,
    }));
}

export function isClientAdmin(role: ClientPortalRole | string | undefined): boolean {
  return role === 'client_admin';
}
