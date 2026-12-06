import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AuthPrincipal } from './current-user.types';
import { FIXED_AREA_ROLES, isFixedRolePathAllowed, isMoneyAreaRefused, isMoneyExportRefused } from './fixed-roles';
import { IS_PUBLIC_KEY } from './public.decorator';

export const FIXED_ROLE_AREA_MESSAGE =
  'Your role cannot open this part of the system. / لا يسمح دورك بفتح هذا القسم.';
export const MONEY_AREA_MESSAGE =
  'Your role cannot open money pages. / لا يسمح دورك بفتح الصفحات المالية.';
export const MONEY_EXPORT_MESSAGE =
  'Your role cannot download this file because it can contain money values. / لا يسمح دورك بتنزيل هذا الملف لأنه قد يحتوي على مبالغ مالية.';

/**
 * M1-06 (D-136 b, d): global guard.
 * - oms_readonly and wms_readonly reach only their area's API paths (fixed-roles.ts); the rest is 403.
 * - oms_readonly, wms_readonly and inventory_controller get no money area (billing, COD, finance,
 *   fee rates, FX) and no file export that could carry money.
 * Every other role passes unchanged.
 */
@Injectable()
export class FixedRoleAreaGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest<{ user?: AuthPrincipal; path?: string; url: string }>();
    const role = req.user?.role;
    if (!role) return true;
    const path = req.path ?? req.url;
    if (FIXED_AREA_ROLES.includes(role) && !isFixedRolePathAllowed(role, path)) {
      throw new ForbiddenException(FIXED_ROLE_AREA_MESSAGE);
    }
    if (isMoneyAreaRefused(role, path)) throw new ForbiddenException(MONEY_AREA_MESSAGE);
    if (isMoneyExportRefused(role, path)) throw new ForbiddenException(MONEY_EXPORT_MESSAGE);
    return true;
  }
}
