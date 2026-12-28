import { isOmsCodReturnsPath, isOmsCodReturnsUiEnabled } from './oms-cod-returns-ui';

/** Internal WMS roles (matches Prisma `UserRole` for warehouse staff). */
export type InternalRole =
  | 'super_admin'
  | 'wh_manager'
  | 'wh_operator'
  | 'finance'
  | 'viewer'
  | 'inventory_controller'
  /** M1-06 (D-136): fixed read-only roles, one area each, no money. */
  | 'oms_readonly'
  | 'wms_readonly';

export type NavGroup = 'wms' | 'oms' | null;

export type NavItemDef = {
  labelKey: string;
  iconKey: string;
  to: string;
  match: (pathname: string) => boolean;
  group?: NavGroup;
};

/** The internal roles before M1-06: every page they shared stays theirs. */
const ALL_ROLES: InternalRole[] = [
  'super_admin',
  'wh_manager',
  'wh_operator',
  'finance',
  'viewer',
  'inventory_controller',
];
/** M1-06 (D-136 b): the area of each fixed read-only role (backend fixed-roles.ts decides; this follows). */
const OMS_RO: InternalRole[] = ['oms_readonly'];
const WMS_RO: InternalRole[] = ['wms_readonly'];
const FIXED_RO: InternalRole[] = [...OMS_RO, ...WMS_RO];

/** Matches backend `InternalAdminGuard` — inventory internal-transfer, management mutations. */
export const INTERNAL_TRANSFER_ROLES: InternalRole[] = ['super_admin', 'wh_manager'];

/** Operational floor access — Worker + managers (+ finance where already granted). */
const OPS_ROLES: InternalRole[] = [
  'super_admin',
  'wh_manager',
  'wh_operator',
  'finance',
  'viewer',
  'inventory_controller',
];
const OPS_NO_FINANCE: InternalRole[] = ['super_admin', 'wh_manager', 'wh_operator', 'viewer', 'inventory_controller'];
const OMS_PAGES: InternalRole[] = [...OPS_ROLES, ...OMS_RO];
const WMS_PAGES: InternalRole[] = [...OPS_ROLES, ...WMS_RO];
const WMS_PAGES_NO_FINANCE: InternalRole[] = [...OPS_NO_FINANCE, ...WMS_RO];
/** FIN-0002 (D-007, D-019): COD pages: finance readers plus warehouse operators. */
const COD_READ_ROLES: InternalRole[] = ['super_admin', 'wh_manager', 'finance', 'viewer', 'wh_operator'];
/** FIN-0009: same as backend finance `write` (finance-level.guard.ts). */
const FINANCE_WRITE_ROLES: InternalRole[] = ['super_admin', 'wh_manager', 'finance'];
/** High-privilege admin surfaces — not for workers. */
const ADMIN_ROLES: InternalRole[] = ['super_admin', 'wh_manager'];

/** FIN-0212: same as backend finance `read`. */
const FINANCE_READ_ROLES: InternalRole[] = ['super_admin', 'wh_manager', 'finance', 'viewer'];

/** Features behind a server-side switch (FIN-0212): their menu shows only while the switch is on. */
export type NavFeatures = { settlementsEnabled?: boolean };

const NAV_CATALOG: Array<NavItemDef & { roles: InternalRole[]; feature?: keyof NavFeatures; retiredBy?: keyof NavFeatures }> = [
  {
    labelKey: 'Dashboard',
    iconKey: 'Dashboard',
    to: '/dashboard/overview',
    match: (p) => p === '/dashboard' || p.startsWith('/dashboard/'),
    roles: [...OPS_ROLES, ...FIXED_RO],
  },
  // ── WMS group ──
  {
    labelKey: 'Inbound',
    iconKey: 'Orders',
    to: '/orders/inbound',
    match: (p) => p.startsWith('/orders/inbound'),
    group: 'wms',
    roles: WMS_PAGES,
  },
  {
    labelKey: 'Outbound',
    iconKey: 'Orders',
    to: '/orders/outbound',
    match: (p) => p.startsWith('/orders/outbound'),
    group: 'wms',
    roles: WMS_PAGES,
  },
  {
    labelKey: 'Inventory',
    iconKey: 'Inventory',
    to: '/inventory/stock',
    match: (p) => p.startsWith('/inventory') || p === '/adjustments',
    group: 'wms',
    roles: WMS_PAGES,
  },
  {
    labelKey: 'Tasks',
    iconKey: 'Tasks',
    to: '/tasks',
    match: (p) => p.startsWith('/tasks') || p === '/internal',
    group: 'wms',
    roles: WMS_PAGES_NO_FINANCE,
  },
  {
    labelKey: 'Cycle count',
    iconKey: 'Inventory',
    to: '/cycle-count',
    match: (p) => p.startsWith('/cycle-count'),
    group: 'wms',
    roles: WMS_PAGES_NO_FINANCE,
  },
  {
    labelKey: 'Outbound Order Returns',
    iconKey: 'Orders',
    to: '/returns',
    match: (p) => p.startsWith('/returns'),
    group: 'wms',
    roles: WMS_PAGES_NO_FINANCE,
  },
  {
    labelKey: 'Products',
    iconKey: 'Products',
    to: '/products',
    match: (p) => p.startsWith('/products'),
    group: 'wms',
    roles: WMS_PAGES_NO_FINANCE,
  },
  {
    labelKey: 'Locations',
    iconKey: 'Locations',
    to: '/locations',
    match: (p) => p.startsWith('/locations'),
    group: 'wms',
    roles: WMS_PAGES_NO_FINANCE,
  },
  {
    labelKey: 'Warehouses',
    iconKey: 'Warehouses',
    to: '/warehouses',
    match: (p) => p.startsWith('/warehouses'),
    group: 'wms',
    roles: WMS_PAGES_NO_FINANCE,
  },
  // ── OMS group ──
  {
    labelKey: 'OMS Orders',
    iconKey: 'Orders',
    to: '/orders/oms',
    match: (p) => p.startsWith('/orders/oms') || p.startsWith('/oms/orders'),
    group: 'oms',
    roles: OMS_PAGES,
  },
  {
    labelKey: 'Batches',
    iconKey: 'Orders',
    to: '/oms/batches',
    match: (p) => p === '/oms/batches' || p.startsWith('/oms/batches/'),
    group: 'oms',
    roles: OMS_PAGES,
  },
  {
    labelKey: 'COD',
    iconKey: 'Reports',
    to: '/oms/cod',
    match: (p) => p === '/oms/cod' || p.startsWith('/oms/cod/'),
    group: 'oms',
    roles: COD_READ_ROLES,
  },
  {
    labelKey: 'OMS Returns',
    iconKey: 'Orders',
    to: '/oms/returns',
    match: (p) => p === '/oms/returns' || p.startsWith('/oms/returns/'),
    group: 'oms',
    roles: OMS_PAGES,
  },
  {
    labelKey: 'Contracts',
    iconKey: 'Forms',
    to: '/contracts/grn',
    match: (p) => p.startsWith('/contracts'),
    roles: ALL_ROLES,
  },
  {
    labelKey: 'Reports',
    iconKey: 'Reports',
    to: '/reports',
    match: (p) => p.startsWith('/reports') && !p.startsWith('/reports/oms'),
    roles: OPS_ROLES,
  },
  {
    labelKey: 'Clients',
    iconKey: 'Customers',
    to: '/clients',
    match: (p) => p.startsWith('/clients'),
    roles: ADMIN_ROLES,
  },
  {
    labelKey: 'Forms',
    iconKey: 'Forms',
    to: '/forms',
    match: (p) => p.startsWith('/forms'),
    roles: ADMIN_ROLES,
  },
  {
    labelKey: 'Finance',
    iconKey: 'Reports',
    to: '/finance/overview',
    match: (p) =>
      p.startsWith('/finance') && !p.startsWith('/finance/needs-attention') && !p.startsWith('/finance/settlements'),
    roles: ['super_admin', 'wh_manager', 'finance', 'viewer'],
    // D-121: the old ledger overview goes away with the go-live switch; carrier costs stay.
    retiredBy: 'settlementsEnabled',
  },
  {
    labelKey: 'Carrier Costs',
    iconKey: 'Reports',
    to: '/finance/carrier-costs',
    match: (p) => p.startsWith('/finance/carrier-costs'),
    roles: ['super_admin', 'wh_manager', 'finance', 'viewer'],
    feature: 'settlementsEnabled',
  },
  {
    labelKey: 'Settlements',
    iconKey: 'Reports',
    to: '/finance/settlements',
    match: (p) => p.startsWith('/finance/settlements'),
    roles: FINANCE_READ_ROLES,
    feature: 'settlementsEnabled',
  },
  {
    labelKey: 'Needs attention',
    iconKey: 'Reports',
    to: '/finance/needs-attention',
    match: (p) => p.startsWith('/finance/needs-attention'),
    roles: FINANCE_WRITE_ROLES,
  },
  {
    labelKey: 'Billing',
    iconKey: 'Reports',
    to: '/billing/plans',
    match: (p) => p.startsWith('/billing'),
    roles: ['super_admin', 'wh_manager', 'finance', 'viewer'],
  },
  {
    labelKey: 'Users',
    iconKey: 'Users',
    to: '/users/warehouse_users',
    match: (p) => p.startsWith('/users'),
    roles: ADMIN_ROLES,
  },
  {
    labelKey: 'Audit logs',
    iconKey: 'AuditLogs',
    to: '/audit-logs',
    match: (p) => p.startsWith('/audit-logs'),
    roles: ['super_admin', 'wh_manager', 'finance', 'viewer'],
  },
  {
    labelKey: 'Order intake log',
    iconKey: 'AuditLogs',
    to: '/order-intake-logs',
    match: (p) => p.startsWith('/order-intake-logs'),
    roles: ['super_admin', 'wh_manager'],
  },
  {
    labelKey: 'Notifications',
    iconKey: 'Notifications',
    to: '/notifications',
    match: (p) => p.startsWith('/notifications'),
    roles: [...ALL_ROLES, ...FIXED_RO],
  },
  {
    labelKey: 'Backups',
    iconKey: 'Backups',
    to: '/backups',
    match: (p) => p.startsWith('/backups') || (p.startsWith('/settings') && !p.startsWith('/settings/order-currency')),
    roles: ADMIN_ROLES,
  },
  {
    // D-161: which currency new orders get.
    labelKey: 'Order currency',
    iconKey: 'Billing',
    to: '/settings/order-currency',
    match: (p) => p.startsWith('/settings/order-currency'),
    roles: ['super_admin'],
  },
  {
    labelKey: 'Carriers',
    iconKey: 'Shipping',
    to: '/shipping/companies',
    match: (p) => p.startsWith('/shipping/companies'),
    roles: ADMIN_ROLES,
  },
  {
    labelKey: 'Shipping Fee Rates',
    iconKey: 'Shipping',
    to: '/shipping/fee-rates',
    match: (p) => p.startsWith('/shipping/fee-rates'),
    roles: ADMIN_ROLES,
  },
  {
    // 2026-12-12: after a release window, carrier statuses the poll recorded but no webhook applied.
    labelKey: 'Carrier catch-up',
    iconKey: 'Shipping',
    to: '/shipping/catch-up',
    match: (p) => p.startsWith('/shipping/catch-up'),
    roles: ADMIN_ROLES,
  },
];

/** First path segment groups used for route guards. */
function routeGroup(pathname: string): string {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (p === '/' || p.startsWith('/dashboard')) return 'dashboard';
  if (p === '/oms/cod' || p.startsWith('/oms/cod/')) return 'cod';
  if (p.startsWith('/finance/needs-attention')) return 'finance-attention';
  if (p.startsWith('/finance/settlements')) return 'finance-settlements';
  if (p.startsWith('/finance/eligibility')) return 'finance-eligibility';
  if (p.startsWith('/oms')) return 'oms';
  if (p.startsWith('/reports')) return 'reports';
  if (p.startsWith('/orders')) return 'orders';
  if (p.startsWith('/contracts')) return 'contracts';
  if (p.startsWith('/inventory') || p === '/adjustments') return 'inventory';
  if (p === '/internal') return 'internal';
  if (p.startsWith('/tasks')) return 'tasks';
  if (p.startsWith('/cycle-count')) return 'cycle-count';
  if (p.startsWith('/returns')) return 'returns';
  if (p.startsWith('/products')) return 'products';
  if (p.startsWith('/locations')) return 'locations';
  if (p.startsWith('/warehouses')) return 'warehouses';
  if (p.startsWith('/clients')) return 'clients';
  if (p.startsWith('/forms')) return 'forms';
  if (p.startsWith('/billing')) return 'billing';
  if (p.startsWith('/users')) return 'users';
  if (p.startsWith('/audit-logs')) return 'audit-logs';
  if (p.startsWith('/order-intake-logs')) return 'order-intake-logs';
  if (p.startsWith('/notifications')) return 'notifications';
  if (p.startsWith('/settings/order-currency')) return 'order-currency';
  if (p.startsWith('/backups') || p.startsWith('/settings')) return 'backups';
  if (p.startsWith('/shipping')) return 'shipping';
  if (p.startsWith('/profile')) return 'profile';
  return 'other';
}

const ROUTE_GROUP_ROLES: Record<string, InternalRole[]> = {
  dashboard: [...OPS_ROLES, ...FIXED_RO],
  oms: OMS_PAGES,
  /** FIN-0002: same as backend `cod-read` (finance-level.guard.ts). */
  cod: COD_READ_ROLES,
  'finance-attention': FINANCE_WRITE_ROLES,
  'finance-settlements': FINANCE_READ_ROLES,
  /** Milestone 9: same as backend finance `read` (finance-level.guard.ts). */
  'finance-eligibility': ['super_admin', 'wh_manager', 'finance', 'viewer'],
  reports: OPS_ROLES,
  /** /orders/oms is OMS, /orders/inbound and /orders/outbound are WMS (see canAccessPath). */
  orders: OPS_ROLES,
  contracts: ALL_ROLES,
  inventory: WMS_PAGES,
  tasks: WMS_PAGES_NO_FINANCE,
  'cycle-count': WMS_PAGES_NO_FINANCE,
  returns: WMS_PAGES_NO_FINANCE,
  internal: INTERNAL_TRANSFER_ROLES,
  products: WMS_PAGES_NO_FINANCE,
  locations: WMS_PAGES_NO_FINANCE,
  warehouses: WMS_PAGES_NO_FINANCE,
  clients: ADMIN_ROLES,
  forms: ADMIN_ROLES,
  billing: ['super_admin', 'wh_manager', 'finance', 'viewer'],
  users: ADMIN_ROLES,
  'audit-logs': ['super_admin', 'wh_manager', 'finance', 'viewer'],
  'order-intake-logs': ['super_admin', 'wh_manager'],
  notifications: [...ALL_ROLES, ...FIXED_RO],
  settings: ADMIN_ROLES,
  'order-currency': ['super_admin'],
  backups: ADMIN_ROLES,
  shipping: ADMIN_ROLES,
  profile: [...ALL_ROLES, ...FIXED_RO],
  other: ALL_ROLES,
};

export function normalizeInternalRole(role: string | undefined): InternalRole | null {
  if (!role) return null;
  if (
    role === 'super_admin' ||
    role === 'wh_manager' ||
    role === 'wh_operator' ||
    role === 'finance' ||
    role === 'viewer' ||
    role === 'inventory_controller' ||
    role === 'oms_readonly' ||
    role === 'wms_readonly'
  ) {
    return role;
  }
  return null;
}

export function canAccessInternalTransfer(role: string | undefined): boolean {
  const r = normalizeInternalRole(role);
  if (!r) return false;
  return INTERNAL_TRANSFER_ROLES.includes(r);
}

export function canAccessPath(role: string | undefined, pathnameOrUrl: string): boolean {
  const r = normalizeInternalRole(role);
  if (!r) return false;
  const pathname = pathnameOrUrl.split('?')[0]?.split('#')[0] ?? pathnameOrUrl;
  if (
    pathname === '/orders/directed-outbound' ||
    pathname === '/directed-outbound' ||
    pathname.startsWith('/orders/directed-outbound/')
  ) {
    return false;
  }
  const group = routeGroup(pathname);
  // M1-06 (D-136 b): under /orders, OMS orders belong to the OMS area and the rest to WMS.
  if (group === 'orders' && FIXED_RO.includes(r)) {
    return r === 'oms_readonly' ? pathname.startsWith('/orders/oms') : !pathname.startsWith('/orders/oms');
  }
  const allowed = ROUTE_GROUP_ROLES[group] ?? ALL_ROLES;
  return allowed.includes(r);
}

export function defaultHomePath(role: string | undefined): string {
  const r = normalizeInternalRole(role);
  if (r === 'wh_operator') return '/tasks';
  if (r === 'finance') return '/dashboard/overview';
  return '/dashboard/overview';
}

export function navItemsForRole(role: string | undefined, features: NavFeatures = {}): NavItemDef[] {
  const r = normalizeInternalRole(role);
  if (!r) return [];
  const showOmsCodReturns = isOmsCodReturnsUiEnabled();
  return NAV_CATALOG.filter((item) => item.roles.includes(r))
    .filter((item) => showOmsCodReturns || !isOmsCodReturnsPath(item.to))
    .filter((item) => !item.feature || features[item.feature] === true)
    .filter((item) => !item.retiredBy || features[item.retiredBy] !== true)
    .map(({ labelKey, iconKey, to, match, group }) => ({
      labelKey,
      iconKey,
      to,
      match,
      group: group ?? null,
    }));
}

export function isOperatorRole(role: string | undefined): boolean {
  return normalizeInternalRole(role) === 'wh_operator';
}

/** Blind count execution APIs require a linked Worker profile (`/auth/me` → workerId). */
export function canExecuteCycleCount(user: { workerId?: string | null } | null | undefined): boolean {
  return !!user?.workerId?.trim();
}

/** Finance / managers may record the final carrier shipping fee after delivery. */
export function canRecordFinalOmsShippingFee(role: string | undefined): boolean {
  const r = normalizeInternalRole(role);
  return r === 'super_admin' || r === 'wh_manager' || r === 'finance';
}

/** Mirrors backend `ROLE_RANK` — higher = more privileged. */
const ROLE_RANK: Record<string, number> = {
  super_admin: 100,
  wh_manager: 80,
  finance: 60,
  viewer: 55,
  inventory_controller: 50,
  oms_readonly: 45,
  wms_readonly: 45,
  wh_operator: 40,
  client_admin: 30,
  client_staff: 20,
};

export function roleRank(role: string | undefined): number {
  if (!role) return 0;
  return ROLE_RANK[role] ?? 0;
}

/** M1-06 (D-136 c): viewer and the two fixed roles never write (backend ReadOnlyRoleGuard). */
export function isReadOnlyRole(role: string | undefined): boolean {
  const r = normalizeInternalRole(role);
  return r === 'viewer' || r === 'oms_readonly' || r === 'wms_readonly';
}

/** M1-06 (D-136): the two fixed read-only roles (one area each, no money). */
export function isFixedReadOnlyRole(role: string | undefined): boolean {
  const r = normalizeInternalRole(role);
  return r === 'oms_readonly' || r === 'wms_readonly';
}

/** Returns true when the user is in read-only mode (viewer or a fixed read-only role). Write buttons should be hidden. */
export function isViewerRole(role: string | undefined): boolean {
  return isReadOnlyRole(role);
}

/**
 * M1-06 (D-136 d): false for the roles whose API responses carry no money field (oms_readonly,
 * wms_readonly, inventory_controller). Screens hide money columns and cards for them.
 */
export function canSeeMoney(role: string | undefined): boolean {
  const r = normalizeInternalRole(role);
  return !(r === 'oms_readonly' || r === 'wms_readonly' || r === 'inventory_controller');
}

/**
 * P-011 (2026-12-21): oms_readonly still hides all other money fields, but sees the order's COD
 * amount so the follow-up caller knows what the customer pays on delivery.
 */
export function canSeeCodAmount(role: string | undefined): boolean {
  return canSeeMoney(role) || normalizeInternalRole(role) === 'oms_readonly';
}


/** Actor may suspend / delete / edit existing accounts only for strictly lower ranks. */
export function canManageTargetRole(
  actorRole: string | undefined,
  targetRole: string | undefined,
): boolean {
  return roleRank(actorRole) > roleRank(targetRole);
}

/** Create rules: strictly lower ranks; super_admin may also create another super_admin. */
export function canCreateTargetRole(
  actorRole: string | undefined,
  targetRole: string | undefined,
): boolean {
  if (actorRole === 'super_admin' && targetRole === 'super_admin') return true;
  return canManageTargetRole(actorRole, targetRole);
}

/** Only super_admin may open the edit-user form for existing accounts. */
export function canEditExistingUsers(role: string | undefined): boolean {
  return normalizeInternalRole(role) === 'super_admin';
}

/** Only super_admin may reset passwords on other accounts. */
export function canSetOtherUserPassword(role: string | undefined): boolean {
  return normalizeInternalRole(role) === 'super_admin';
}

export type SystemRoleUi =
  | 'super_admin'
  | 'admin'
  | 'worker'
  | 'accountant'
  | 'viewer'
  | 'inventory'
  | 'oms_readonly'
  | 'wms_readonly';

/** System roles the actor is allowed to create. */
export function creatableSystemRoles(actorRole: string | undefined): SystemRoleUi[] {
  const mapped: Array<{ ui: SystemRoleUi; role: string }> = [
    { ui: 'super_admin', role: 'super_admin' },
    { ui: 'admin', role: 'wh_manager' },
    { ui: 'worker', role: 'wh_operator' },
    { ui: 'accountant', role: 'finance' },
    { ui: 'inventory', role: 'inventory_controller' },
    { ui: 'viewer', role: 'viewer' },
  ];
  return mapped.filter((m) => canCreateTargetRole(actorRole, m.role)).map((m) => m.ui);
}

/** M1-06 (D-136): the fixed read-only roles the actor may create (shown after the system roles). */
export function creatableFixedRoles(actorRole: string | undefined): SystemRoleUi[] {
  const fixed: SystemRoleUi[] = ['oms_readonly', 'wms_readonly'];
  return fixed.filter((r) => canCreateTargetRole(actorRole, r));
}
