import type { ReactNode } from 'react';

import { StatusPill } from '@ds5';

import type { UserListRow } from '../../api/users';
import { workerProfileStatusText } from '../../lib/worker-profile';
import { tr } from '../../lib/ui-text';

function display(v: string | null | undefined): string {
  if (v == null || v === '') return '—';
  return v;
}

function prettyDate(iso: string | null | undefined): string {
  if (iso == null || iso === '') return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}

function roleLabel(role: UserListRow['role']): string {
  const map: Record<UserListRow['role'], string> = {
    super_admin: 'Super admin',
    wh_manager: 'Admin',
    wh_operator: 'Worker',
    finance: 'Accountant (finance)',
    viewer: 'Viewer (read only)',
    inventory_controller: 'Inventory controller',
    client_admin: 'Client admin',
    client_staff: 'Client staff',
    oms_readonly: 'OMS read-only',
    wms_readonly: 'WMS read-only',
  };
  const ar: Partial<Record<UserListRow['role'], string>> = {
    super_admin: 'مشرف عام',
    wh_manager: 'مسؤول',
    wh_operator: 'عامل',
    finance: 'محاسب (المالية)',
    viewer: 'مشاهد (قراءة فقط)',
    inventory_controller: 'مراقب المخزون',
    client_admin: 'مسؤول العميل',
    client_staff: 'موظف العميل',
    oms_readonly: 'OMS للقراءة فقط',
    wms_readonly: 'WMS للقراءة فقط',
  };
  return map[role] ? tr(map[role], ar[role] ?? map[role]) : role;
}

function UserDetailField({
  label,
  value,
}: {
  label: string;
  value: ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs font-medium text-text-muted">{label}</dt>
      <dd className="mt-1.5 text-sm font-semibold text-text-strong">{value}</dd>
    </div>
  );
}

function activityPill(u: UserListRow) {
  const online =
    u.status === 'active' &&
    u.lastActivityAt != null &&
    Date.now() - new Date(u.lastActivityAt).getTime() < 5 * 60 * 1000;
  return <StatusPill tone={online ? 'success' : 'neutral'}>{online ? tr('Online', 'متصل') : tr('Offline', 'غير متصل')}</StatusPill>;
}

function statusPill(status: string) {
  return <StatusPill tone={status === 'active' ? 'success' : 'neutral'}>{tr(status, status === 'active' ? 'نشط' : status === 'suspended' ? 'موقوف' : status === 'inactive' ? 'غير نشط' : status)}</StatusPill>;
}

export function UserDetailsCard({
  user,
  variant,
}: {
  user: UserListRow;
  variant: 'warehouse' | 'client';
}) {
  return (
    <section className="ed-card overflow-hidden p-6">
      <div className="flex items-start gap-4">
        <div
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-text-muted"
          aria-hidden="true"
        >
          <i
            className={`fa-solid ${variant === 'warehouse' ? 'fa-user-gear' : 'fa-user'} text-xl`}
          />
        </div>
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 className="text-lg font-semibold leading-tight text-text-strong">{user.fullName}</h2>
          <p className="mt-1 text-sm text-text-muted">{user.email}</p>
        </div>
      </div>

      <h3 className="mt-6 text-sm font-semibold text-text-strong">{tr('User information', 'معلومات المستخدم')}</h3>
      <dl className="mt-4 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
        <UserDetailField label={tr('Role', 'الدور')} value={roleLabel(user.role)} />
        <UserDetailField label={tr('Status', 'الحالة')} value={statusPill(user.status)} />
        <UserDetailField label={tr('Phone', 'الهاتف')} value={display(user.phone)} />
        <UserDetailField label={tr('Activity', 'النشاط')} value={activityPill(user)} />
        <UserDetailField label={tr('Last login', 'آخر تسجيل دخول')} value={prettyDate(user.lastLoginAt)} />
        {variant === 'client' ? (
          <UserDetailField label={tr('Company', 'الشركة')} value={display(user.companyName)} />
        ) : (
          <>
            <UserDetailField
              label={tr('Account type', 'نوع الحساب')}
              value={tr('Warehouse (system)', 'مستودع (النظام)')}
            />
            {user.role === 'wh_operator' ? (
              <UserDetailField
                label={tr('Worker profile', 'ملف العامل')}
                value={workerProfileStatusText(user.workerProfile, user.status, tr)}
              />
            ) : null}
          </>
        )}
      </dl>

      <p className="mt-4 text-xs text-text-muted">
        {tr('Created', 'أُنشئ')} {prettyDate(user.createdAt)} · {tr('Updated', 'حُدِّث')} {prettyDate(user.updatedAt)}
      </p>
    </section>
  );
}
