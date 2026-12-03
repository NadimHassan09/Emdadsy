import { ForbiddenException } from '@nestjs/common';
import { CompanyStatus } from '@prisma/client';

import { CompanySuspendedException } from '../errors/billing-exceptions';

/** Account statuses that may use the Client Portal (subject to billing read-only). */
export const CLIENT_PORTAL_LOGIN_ALLOWED: CompanyStatus[] = [
  CompanyStatus.active,
  /** Legacy billing lock — treated as Active account + Billed plan until healed. */
  CompanyStatus.restricted,
  /** FIN-0215: a suspended company signs in read only (sees orders, COD, settlements). */
  CompanyStatus.suspended,
];

/** FIN-0215: company statuses whose users may sign in to the client portal. */
export const CLIENT_PORTAL_SIGN_IN_STATUSES: CompanyStatus[] = [
  CompanyStatus.active,
  CompanyStatus.suspended,
];

export function canSignInToClientPortal(status: CompanyStatus | string | null | undefined): boolean {
  return !!status && (CLIENT_PORTAL_SIGN_IN_STATUSES as string[]).includes(status);
}

/** FIN-0215: a suspended company's portal is read only. */
export function isClientPortalReadOnly(status: CompanyStatus | string | null | undefined): boolean {
  return status === CompanyStatus.suspended;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** The user's own session and profile stay usable (sign out, refresh, password, profile). */
const READ_ONLY_ALLOWED_PATHS = [/\/client\/auth\//];

/**
 * FIN-0215: refuse every change (orders, imports, products, requests, returns, webhooks, keys)
 * from a read-only client principal with one clear message. Reads are always allowed.
 */
export function assertClientWriteAllowed(
  principal: { readOnly?: boolean } | null | undefined,
  method: string,
  path: string,
): void {
  if (!principal?.readOnly) return;
  if (SAFE_METHODS.has(method.toUpperCase())) return;
  const clean = path.split('?')[0];
  if (READ_ONLY_ALLOWED_PATHS.some((re) => re.test(clean))) return;
  throw new CompanySuspendedException();
}

export type ClientPortalAccountStatus = 'active' | 'suspended' | 'inactive';

export type ClientBillingPlanStatus =
  | 'active'
  | 'expiring'
  | 'billed'
  | 'no_plan'
  | 'inactive';

export function mapCompanyToAccountStatus(
  status: CompanyStatus | string,
): ClientPortalAccountStatus {
  if (status === CompanyStatus.active || status === CompanyStatus.restricted) {
    return 'active';
  }
  if (status === CompanyStatus.suspended) {
    return 'suspended';
  }
  return 'inactive';
}

/**
 * Throws if the company account status blocks Client Portal login entirely.
 * Billing expiry must NOT use this path — that is read-only (billed), not lockout.
 */
export function assertClientPortalAccountAccess(status: CompanyStatus | string | null | undefined): void {
  if (!status) {
    throw new ForbiddenException(
      'Your account is currently inactive. Please contact support for assistance.',
    );
  }
  if (
    status === CompanyStatus.active ||
    status === CompanyStatus.restricted ||
    status === CompanyStatus.suspended
  ) {
    return;
  }
  throw new ForbiddenException(
    'Your account is currently inactive. Please contact support for assistance.',
  );
}
