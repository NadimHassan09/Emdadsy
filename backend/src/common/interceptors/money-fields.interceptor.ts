import { CallHandler, ExecutionContext, Injectable, NestInterceptor, StreamableFile } from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { Readable } from 'node:stream';

import { AuthPrincipal } from '../auth/current-user.types';
import { hidesMoney, stripMoneyFields } from '../auth/fixed-roles';

/**
 * M1-06 (D-132, D-136 d): oms_readonly, wms_readonly and inventory_controller never receive a money
 * field (P-011 exception: oms_readonly keeps `codAmount` so the follow-up caller knows what the
 * customer pays on delivery). Every JSON response for these roles is serialised as Express would
 * send it, then cleaned of money fields at any depth. Files and streams pass untouched (their
 * exports are refused by FixedRoleAreaGuard). Every other role gets the response unchanged.
 */
@Injectable()
export class MoneyFieldsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<{ user?: AuthPrincipal }>();
    const role = req?.user?.role;
    if (!hidesMoney(role)) return next.handle();
    return next.handle().pipe(map((body) => MoneyFieldsInterceptor.clean(body, role)));
  }

  static clean(body: unknown, role?: string | null): unknown {
    if (body === null || body === undefined || typeof body !== 'object') return body;
    if (body instanceof StreamableFile || body instanceof Readable || Buffer.isBuffer(body)) return body;
    // As sent on the wire: class instances, decimals and dates become plain JSON first.
    return stripMoneyFields(JSON.parse(JSON.stringify(body)), role);
  }
}
