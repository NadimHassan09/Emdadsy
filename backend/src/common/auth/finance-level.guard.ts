import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UseGuards,
  applyDecorators,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';

import { AuthPrincipal } from './current-user.types';

/**
 * FIN-0002 (D-007, D-019): one finance role rule, enforced by the backend.
 *
 * - `write`: plans, COD corrections, COD generation retry, settlements: super_admin, wh_manager, finance.
 * - `read`: finance reads: the writers plus viewer.
 * - `cod-read`: COD records (list, detail, exports, scan lookup): finance read plus wh_operator.
 * - `cod-status`: switch a COD between Pending and Available (single, bulk, scan): finance write
 *   plus wh_operator.
 * inventory_controller and client roles have no finance access.
 */
export type FinanceLevel = 'read' | 'write' | 'cod-read' | 'cod-status';

const WRITE: UserRole[] = [UserRole.super_admin, UserRole.wh_manager, UserRole.finance];
const READ: UserRole[] = [...WRITE, UserRole.viewer];

export const FINANCE_LEVEL_ROLES: Record<FinanceLevel, readonly UserRole[]> = {
  write: WRITE,
  read: READ,
  'cod-read': [...READ, UserRole.wh_operator],
  'cod-status': [...WRITE, UserRole.wh_operator],
};

export function hasFinanceLevel(role: string | undefined, level: FinanceLevel): boolean {
  return !!role && (FINANCE_LEVEL_ROLES[level] as readonly string[]).includes(role);
}

export const FINANCE_LEVEL_KEY = 'financeLevel';
export const FINANCE_FORBIDDEN_MESSAGE =
  'You do not have access to this finance action. / ليس لديك صلاحية لهذا الإجراء المالي.';

/** Throws 403 unless the user's role has the level. Also used inside services (every caller). */
export function assertFinanceLevel(user: Pick<AuthPrincipal, 'role'> | undefined, level: FinanceLevel): void {
  if (!hasFinanceLevel(user?.role, level)) throw new ForbiddenException(FINANCE_FORBIDDEN_MESSAGE);
}

@Injectable()
export class FinanceLevelGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const level = this.reflector.getAllAndOverride<FinanceLevel | undefined>(FINANCE_LEVEL_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    // A handler wired to this guard without a level is refused (fail closed).
    if (!level) throw new ForbiddenException(FINANCE_FORBIDDEN_MESSAGE);
    const req = context.switchToHttp().getRequest<{ user?: AuthPrincipal }>();
    assertFinanceLevel(req.user, level);
    return true;
  }
}

/** Route decorator: `@FinanceAccess('cod-status')`. */
export const FinanceAccess = (level: FinanceLevel) =>
  applyDecorators(SetMetadata(FINANCE_LEVEL_KEY, level), UseGuards(FinanceLevelGuard));
