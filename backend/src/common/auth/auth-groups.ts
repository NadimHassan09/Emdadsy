import { UserRole } from '@prisma/client';

/** UI / coarse RBAC layer on top of Prisma `UserRole`. */
export enum AuthGroup {
  ADMIN = 'ADMIN',
  OPERATOR = 'OPERATOR',
}

export function userRoleToAuthGroup(role: UserRole): AuthGroup {
  if (role === UserRole.wh_operator || role === UserRole.inventory_controller) return AuthGroup.OPERATOR;
  /** M1-06 (D-136): the fixed read-only roles get the narrower group; FixedRoleAreaGuard limits them further. */
  if (role === UserRole.oms_readonly || role === UserRole.wms_readonly) return AuthGroup.OPERATOR;
  /** super_admin, wh_manager, finance, viewer → ADMIN (viewer is read only, see ReadOnlyRoleGuard) */
  return AuthGroup.ADMIN;
}
