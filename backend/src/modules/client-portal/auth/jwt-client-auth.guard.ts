import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

import { assertClientWriteAllowed } from '../../../common/auth/client-portal-account-access';
import type { ClientPrincipal } from '../../../common/auth/client-principal.types';

@Injectable()
export class JwtClientAuthGuard extends AuthGuard('jwt-client') {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const ok = (await super.canActivate(context)) as boolean;
    if (!ok) return ok;
    const req = context
      .switchToHttp()
      .getRequest<{ user?: ClientPrincipal; method: string; path?: string; originalUrl?: string; url: string }>();
    // FIN-0215: a suspended company's portal is read only.
    assertClientWriteAllowed(req.user, req.method, req.originalUrl ?? req.path ?? req.url);
    return true;
  }
}
