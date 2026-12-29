import { CallHandler, ExecutionContext, Injectable, NestInterceptor, StreamableFile } from '@nestjs/common';
import { Observable, map, mergeMap } from 'rxjs';
import { ServerResponse } from 'node:http';
import { Readable } from 'node:stream';

import { AuthPrincipal } from '../auth/current-user.types';
import { apiPath, hidesMoney, stripMoneyFields } from '../auth/fixed-roles';
import { hideDollars } from '../money/hide-dollars';
import { canSeeDollars, currentOrderCurrency } from '../money/money-settings';
import { shippingFeeViews, withShopFees } from '../money/shipping-fee-view';
import { PrismaService } from '../prisma/prisma.service';

const isFile = (body: unknown) => body instanceof StreamableFile || body instanceof Readable || Buffer.isBuffer(body);
/** A controller that sent the answer by itself: `return res.send(file)` gives the response object, here inside the envelope. */
const isSent = (body: object) => body instanceof ServerResponse || (body as { data?: unknown }).data instanceof ServerResponse;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isShop = (role?: string | null) => role === 'client_admin' || role === 'client_staff';

/**
 * M1-06 (D-132, D-136 d): oms_readonly, wms_readonly and inventory_controller never receive a money
 * field (P-011 exception: oms_readonly keeps `codAmount` so the follow-up caller knows what the
 * customer pays on delivery). Every JSON response for these roles is serialised as Express would
 * send it, then cleaned of money fields at any depth. Files and streams pass untouched (their
 * exports are refused by FixedRoleAreaGuard).
 * D-181: a shop reads the shipping fee of a lira order in lira, with its state, in every answer.
 * D-182: other staff read that same fee beside the order (`shippingFeeLira`), and only a super admin reads the dollars of
 * a lira order, or of a subscription plan while new orders are in lira.
 * An answer without lira stays the same object.
 */
@Injectable()
export class MoneyFieldsInterceptor implements NestInterceptor {
  constructor(private readonly prisma?: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<{ user?: AuthPrincipal; originalUrl?: string }>();
    const role = req?.user?.role;
    if (isShop(role)) return next.handle().pipe(mergeMap((body) => this.forShop(body)));
    if (role && !hidesMoney(role)) return next.handle().pipe(mergeMap((body) => this.forStaff(body, req.user!, apiPath(req.originalUrl ?? ''))));
    if (!hidesMoney(role)) return next.handle();
    return next.handle().pipe(map((body) => MoneyFieldsInterceptor.clean(body, role)));
  }

  static clean(body: unknown, role?: string | null): unknown {
    if (body === null || body === undefined || typeof body !== 'object') return body;
    if (isFile(body)) return body;
    // As sent on the wire: class instances, decimals and dates become plain JSON first.
    return stripMoneyFields(JSON.parse(JSON.stringify(body)), role);
  }

  private async forShop(body: unknown): Promise<unknown> {
    if (body === null || typeof body !== 'object' || isFile(body) || isSent(body)) return body;
    const wire = JSON.stringify(body);
    if (!/"currency":"SYP(_NEW)?"/.test(wire)) return body;
    const answer: unknown = JSON.parse(wire);
    const orders = liraOrdersIn(answer);
    const shown = await withShopFees(this.prisma, orders);
    orders.forEach((o, i) => Object.assign(o, shown[i]));
    return answer;
  }

  private async forStaff(body: unknown, user: AuthPrincipal, path: string): Promise<unknown> {
    if (body === null || typeof body !== 'object' || isFile(body) || isSent(body)) return body;
    // The prices of a plan have no currency of their own: they are hidden while new orders are in lira.
    const prices = path.startsWith('billing/') && !canSeeDollars(user) && !!this.prisma && (await currentOrderCurrency(this.prisma)) === 'SYP_NEW';
    const wire = JSON.stringify(body);
    if (!prices && !/"(currency|orderCurrency)":"SYP_NEW"/.test(wire)) return body;
    const answer: unknown = JSON.parse(wire);
    const orders = liraOrdersIn(answer).filter((o) => o.currency === 'SYP_NEW' && !('codFee' in o));
    const idOf = (o: Record<string, unknown>) => String(o.id ?? o.sourceId);
    const views = this.prisma && orders.length ? await shippingFeeViews(this.prisma, orders.map(idOf).filter((id) => UUID.test(id))) : null;
    for (const o of orders) {
      const view = views?.get(idOf(o));
      Object.assign(o, { shippingFeeLira: view?.amount ?? null, shippingFeeState: view?.state ?? null });
    }
    return canSeeDollars(user) ? answer : hideDollars(answer, prices || undefined);
  }
}

/**
 * Every order row still with its stored dollar fee, at any depth. `SYP` is an order from before D-160 only on a whole
 * order row; elsewhere (settlements, the API) it is the outside code of an amount that is already right.
 */
function liraOrdersIn(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value.flatMap(liraOrdersIn);
  if (value === null || typeof value !== 'object') return [];
  const o = value as Record<string, unknown>;
  const stored = o.currency === 'SYP_NEW' || (o.currency === 'SYP' && 'orderNumber' in o && 'companyId' in o);
  const own = stored && 'shippingFee' in o && !('shippingFeeState' in o) ? [o] : [];
  return [...own, ...Object.values(o).flatMap(liraOrdersIn)];
}
