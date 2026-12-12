/**
 * Owner 2026-12-12: "any change in the system should show on every related page without a refresh".
 * Safety net: every successful write request (POST / PUT / PATCH / DELETE) announces a change for
 * its area, so a service that forgot to call RealtimeService still refreshes the open pages.
 * Explicit domain emits stay the primary path; the mutation queue debounces and merges duplicates.
 */
import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';

import { MutationBusService } from './mutation-bus.service';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Writes that change nothing other pages show (reads sent as POST, sign-in, previews, files). */
const NO_CHANGE_SEGMENT =
  /^(rates?|quotes?|preview|[a-z-]*-preview|search|resolve[a-z-]*|login|logout|refresh|token|presence|heartbeat|transcribe|export|print|download|labels?|waybills?|pdf|validate|check|[a-z-]*-check|test|ping|calculate|compare|estimate|lookup|suggest|dry-run|simulate)$/;

/** Longest prefix first: route prefix (after /api) -> registry mutation id; null = never announce. */
const ROUTE_MUTATIONS: ReadonlyArray<[string, string | null]> = [
  ['shipping/webhooks', null], // carrier events announce from shipping-tracking with the right company
  ['client/oms/returns', 'OmsReturnEvent'],
  ['oms/returns', 'OmsReturnEvent'],
  ['return-orders', 'ReturnUpdated'],
  ['client/returns', 'ReturnUpdated'],
  ['client/oms', 'OmsOrderEvent'],
  ['v1/oms', 'OmsOrderEvent'],
  ['oms', 'OmsOrderEvent'],
  ['client/shipping', 'OmsOrderEvent'],
  ['shipping', 'OmsOrderEvent'],
  ['client/outbound-orders', 'OutboundUpdated'],
  ['v1/outbound', 'OutboundUpdated'],
  ['outbound-orders', 'OutboundUpdated'],
  ['client/inbound-orders', 'InboundUpdated'],
  ['v1/inbound', 'InboundUpdated'],
  ['inbound-orders', 'InboundUpdated'],
  ['client/finances', 'FinanceChanged'],
  ['client/settlements', 'FinanceChanged'],
  ['client/finance-features', 'FinanceChanged'],
  ['finance', 'FinanceChanged'],
  ['cod', 'CodUpdated'],
  ['client/billing', 'InvoiceUpdated'],
  ['billing', 'InvoiceUpdated'],
  ['client/products', 'ProductUpdated'],
  ['products', 'ProductUpdated'],
  ['client/stock', 'InventoryChanged'],
  ['inventory', 'InventoryChanged'],
  ['adjustments', 'AdjustmentCreated'],
  ['tasks', 'TaskUpdated'],
  ['workflows', 'TaskUpdated'],
  ['workers', 'TaskUpdated'],
  ['cycle-count', 'CycleCountUpdated'],
  ['companies', 'CompanyLifecycle'],
  ['users', 'UserUpdated'],
  ['warehouses', 'WarehouseUpdated'],
  ['locations', 'LocationUpdated'],
  ['forms', 'FormSubmitted'],
  ['final-contracts', 'FinalContractChanged'],
  ['documents', 'DocumentGenerated'],
];

/** Pure: which change does a write to this path announce? null = none. */
export function mutationForWrite(method: string, url: string): string | null {
  if (!WRITE_METHODS.has(method.toUpperCase())) return null;
  const path = url
    .split('?')[0]!
    .replace(/^\/+/, '')
    .replace(/^api\//, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (path.split('/').some((seg) => NO_CHANGE_SEGMENT.test(seg))) return null;
  for (const [prefix, mutation] of ROUTE_MUTATIONS) {
    if (path === prefix || path.startsWith(`${prefix}/`)) return mutation;
  }
  return null;
}

/** The tenant a write belongs to: the client user's company, else the company in the response. */
export function companyForWrite(
  user: { companyId?: string | null } | undefined,
  responseBody: unknown,
): string | null {
  if (user?.companyId) return user.companyId;
  const body = responseBody as { companyId?: unknown; data?: { companyId?: unknown } } | null;
  const fromBody = body?.companyId ?? body?.data?.companyId;
  return typeof fromBody === 'string' && fromBody ? fromBody : null;
}

@Injectable()
export class HttpWriteAnnounceInterceptor implements NestInterceptor {
  constructor(private readonly bus: MutationBusService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<{
      method: string;
      originalUrl?: string;
      url: string;
      user?: { companyId?: string | null; userId?: string | null; id?: string | null };
    }>();
    const mutationId = mutationForWrite(req.method, req.originalUrl ?? req.url);
    if (!mutationId) return next.handle();
    return next.handle().pipe(
      tap((body) => {
        try {
          this.bus.publish({
            mutationId,
            companyId: companyForWrite(req.user, body),
            userId: req.user?.userId ?? req.user?.id ?? null,
          });
        } catch {
          // Announcing is best effort; never fail the write because of it.
        }
      }),
    );
  }
}
