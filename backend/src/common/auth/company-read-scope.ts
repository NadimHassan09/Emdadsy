import { CompanyAccessService } from '../company-access/company-access.service';
import { AuthPrincipal } from './current-user.types';

/** List/read filter via centralized tenant validation. */
export function readCompanyIdFilter(
  companyAccess: CompanyAccessService,
  user: AuthPrincipal,
  queryCompanyId?: string,
): string | undefined {
  return companyAccess.getReadFilterCompanyId(user, queryCompanyId);
}

/**
 * Master-data catalog lists (products, etc.): explicit `companyId` filters;
 * global admins with no filter see all clients (ignore active X-Company-Id).
 */
export function readCompanyIdCatalogFilter(
  companyAccess: CompanyAccessService,
  user: AuthPrincipal,
  queryCompanyId?: string,
): string | undefined {
  const explicit = queryCompanyId?.trim();
  if (explicit) {
    companyAccess.assertCompanyAccess(user, explicit);
    return explicit;
  }
  if (user.tenantScope === 'all') {
    return undefined;
  }
  return companyAccess.requireReadTenantScope(user);
}

/**
 * Like the catalog filter, but a global admin who explicitly selected a tenant
 * (validated X-Company-Id → `user.companyId`) only sees that tenant. Without a header
 * (the "All clients" view) global admins still see every client.
 */
export function readCompanyIdCatalogFilterHonoringHeader(
  companyAccess: CompanyAccessService,
  user: AuthPrincipal,
  queryCompanyId?: string,
): string | undefined {
  const scoped = readCompanyIdCatalogFilter(companyAccess, user, queryCompanyId);
  if (scoped) return scoped;
  if (user.tenantScope === 'all' && user.companyId) {
    companyAccess.assertCompanyAccess(user, user.companyId);
    return user.companyId;
  }
  return undefined;
}

/** Requires tenant scope for list/read filters; undefined = all clients for global admins. */
export function readCompanyIdFilterRequired(
  companyAccess: CompanyAccessService,
  user: AuthPrincipal,
  queryCompanyId?: string,
): string | undefined {
  return companyAccess.requireReadTenantScope(user, queryCompanyId);
}
