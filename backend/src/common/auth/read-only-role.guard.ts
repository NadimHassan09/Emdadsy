import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AuthPrincipal } from './current-user.types';
import { isReadOnlyRole } from './fixed-roles';
import { IS_PUBLIC_KEY } from './public.decorator';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/**
 * A viewer may still sign out and refresh the session. The COD and returns exports are POSTs only to
 * carry the ticked rows (owner 2026-12-07); they change nothing, so a read-only role keeps the export it
 * had through GET. Money exports stay refused for the money-hidden roles (FixedRoleAreaGuard).
 */
const ALLOWED_WRITE_PATHS = [
  /\/auth\/(logout|refresh)$/,
  /\/cod\/records\/export(\.pdf)?$/,
  /\/oms\/returns\/export$/,
];

/**
 * Global guard: read-only roles (viewer, and since M1-06 / D-136 oms_readonly and wms_readonly) can read
 * what they can see but never change anything.
 */
@Injectable()
export class ReadOnlyRoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest<{ user?: AuthPrincipal; method: string; path?: string; url: string }>();
    const role = req.user?.role;
    if (!isReadOnlyRole(role)) return true;
    if (SAFE_METHODS.has(req.method.toUpperCase())) return true;
    const path = (req.path ?? req.url).split('?')[0];
    if (ALLOWED_WRITE_PATHS.some((re) => re.test(path))) return true;
    throw new ForbiddenException(`This account is read only (${role}) and cannot change data.`);
  }
}
