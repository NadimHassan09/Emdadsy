import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

import { AuthPrincipal } from './current-user.types';
import { canAccessFinanceRoute } from './rbac-policy';

/**
 * Finance module access: read-only requests (GET/HEAD) for super_admin, wh_manager,
 * finance (accountant) and viewer — matching the admin UI nav; everything that
 * mutates stays restricted to super_admin / wh_manager (viewer is also blocked
 * globally by ReadOnlyRoleGuard).
 */
@Injectable()
export class FinanceAccessGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ user?: AuthPrincipal; method?: string }>();
    const user = req.user;
    if (!user) return false;
    if (!canAccessFinanceRoute(user.role, req.method ?? 'GET')) {
      throw new ForbiddenException('You do not have access to this finance action.');
    }
    return true;
  }
}
