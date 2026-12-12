import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ROW_STATUS_STORE_ONLY } from './movement-events';
import { movementLabel } from './movement-labels';
import {
  CATCH_UP_BLOCK_MESSAGE,
  type CatchUpBlockReason,
  type CatchUpDecision,
  catchUpCarrierStatus,
  catchUpTargetOf,
  decideCatchUp,
} from './release-catch-up';
import { ACTIVE_CARRIER_SHIPMENT_WHERE } from './shipping-lifecycle.util';
import type { NormalizedTrackingEvent, NormalizedTrackingStatus } from './shipping-provider.interface';
import { ShippingTrackingService } from './shipping-tracking.service';

/** Note on the applied carrier row (admin only) and the reason in the audit row. */
export const CATCH_UP_NOTE = 'Applied after release window';
export const CATCH_UP_AUDIT_ACTION = 'CARRIER_CATCH_UP_APPLIED';

const MAX_WINDOW_DAYS = 30;
const MAX_APPLY_ORDERS = 200;
/** Enough for any release window; the newest poll per shipment is used. */
const MAX_POLL_ROWS = 20_000;

const READ_ROLES = new Set<AuthPrincipal['role']>(['super_admin', 'wh_manager']);

export type CatchUpRow = {
  orderId: string;
  orderNumber: string;
  companyId: string;
  carrierCode: string;
  carrierName: string | null;
  awb: string | null;
  orderStatus: string;
  carrierStatus: NormalizedTrackingStatus;
  /** The EMDAD movement label of the carrier status (same wording as the order page). */
  carrierLabelAr: string;
  carrierLabelEn: string;
  carrierRawStatus: string | null;
  carrierText: string | null;
  eventAt: string | null;
  polledAt: string;
  eventId: string;
  canApply: boolean;
  blockedReason: CatchUpBlockReason | null;
  blockedMessage: string | null;
};

export type CatchUpReport = { since: string; generatedAt: string; rows: CatchUpRow[] };

export type CatchUpApplyOutcome = 'applied' | 'already_applied' | 'refused' | 'recorded_only' | 'nothing_to_apply';

export type CatchUpApplyResult = {
  orderId: string;
  orderNumber: string | null;
  outcome: CatchUpApplyOutcome;
  reason?: CatchUpBlockReason | 'in_progress';
  action?: string;
  message: string;
};

type PollRow = {
  id: string;
  carrierShipmentId: string | null;
  providerCode: string;
  awb: string | null;
  externalEventId: string | null;
  eventType: string;
  normalizedStatus: string | null;
  originalCarrierStatus: string | null;
  eventDescription: string | null;
  eventTimestamp: Date | null;
  locationText: string | null;
  payload: unknown;
  createdAt: Date;
};

type Candidate = {
  poll: PollRow;
  carrierStatus: NormalizedTrackingStatus;
  decision: CatchUpDecision;
  order: { id: string; orderNumber: string; companyId: string; status: string };
  awb: string | null;
  carrierName: string | null;
};

/**
 * Post-release carrier catch-up (2026-12-12). After a release window the poll has recorded what each
 * carrier says (store-only), but a webhook the carrier sent while production answered 503 may never
 * come back. The report lists the in-flight orders whose newest poll since the window start is a
 * status the order has not reached; a super admin applies it through the webhook path
 * (`processTrackingEvent`), so status, outbound, COD and return effects are the webhook's own.
 * Logs carry ids only.
 */
@Injectable()
export class ReleaseCatchUpService {
  private readonly logger = new Logger(ReleaseCatchUpService.name);
  /** One apply per order at a time (two staff clicking together). */
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly tracking: ShippingTrackingService,
    private readonly audit: AuditLogService,
  ) {}

  async report(user: AuthPrincipal, input: { since?: string }): Promise<CatchUpReport> {
    if (!READ_ROLES.has(user.role)) {
      throw new ForbiddenException('Only a super admin or a warehouse manager can read the carrier catch-up.');
    }
    const since = this.parseSince(input.since);
    const candidates = await this.loadCandidates(since);
    const rows = candidates
      .filter((c) => c.decision.kind !== 'none')
      .map((c) => this.toRow(c))
      .sort((a, b) => (b.eventAt ?? b.polledAt).localeCompare(a.eventAt ?? a.polledAt));
    return { since: since.toISOString(), generatedAt: new Date().toISOString(), rows };
  }

  async apply(user: AuthPrincipal, input: { since?: string; orderIds?: string[] }): Promise<{ results: CatchUpApplyResult[] }> {
    if (user.role !== 'super_admin') {
      throw new ForbiddenException('Only a super admin can apply carrier statuses after a release window.');
    }
    const since = this.parseSince(input.since);
    const orderIds = [...new Set((input.orderIds ?? []).filter((v) => typeof v === 'string' && v.trim()))];
    if (orderIds.length === 0) throw new BadRequestException('Choose at least one order.');
    if (orderIds.length > MAX_APPLY_ORDERS) {
      throw new BadRequestException(`Apply at most ${MAX_APPLY_ORDERS} orders at a time.`);
    }

    const results: CatchUpApplyResult[] = [];
    for (const orderId of orderIds) {
      results.push(await this.applyOne(user, since, orderId));
    }
    return { results };
  }

  private async applyOne(user: AuthPrincipal, since: Date, orderId: string): Promise<CatchUpApplyResult> {
    if (this.inFlight.has(orderId)) {
      return { orderId, orderNumber: null, outcome: 'refused', reason: 'in_progress', message: 'This order is being applied right now.' };
    }
    this.inFlight.add(orderId);
    try {
      // Decided again from the database as it is now, never from what the page showed.
      const [candidate] = await this.loadCandidates(since, orderId);
      if (!candidate) {
        const order = await this.prisma.omsOrder.findUnique({ where: { id: orderId }, select: { orderNumber: true } });
        return {
          orderId,
          orderNumber: order?.orderNumber ?? null,
          outcome: 'nothing_to_apply',
          message: 'No carrier status was recorded for this order since the window start.',
        };
      }
      const { decision, order } = candidate;
      if (decision.kind === 'none') {
        const reached = catchUpTargetOf(candidate.carrierStatus) !== null;
        return {
          orderId,
          orderNumber: order.orderNumber,
          outcome: reached ? 'already_applied' : 'nothing_to_apply',
          message: reached
            ? 'The order already has this status; nothing was changed.'
            : 'The carrier status does not change an order; nothing was changed.',
        };
      }
      if (decision.kind === 'blocked') {
        this.logger.log(`Catch-up refused order=${orderId} reason=${decision.reason}`);
        return {
          orderId,
          orderNumber: order.orderNumber,
          outcome: 'refused',
          reason: decision.reason,
          message: CATCH_UP_BLOCK_MESSAGE[decision.reason],
        };
      }

      const event = this.toTrackingEvent(candidate);
      const result = await this.tracking.processTrackingEvent(event, { actorId: user.id, note: CATCH_UP_NOTE });
      if (result.action === 'skipped_duplicate') {
        return { orderId, orderNumber: order.orderNumber, outcome: 'already_applied', action: result.action, message: 'Already applied.' };
      }
      const after = await this.prisma.omsOrder.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } });
      const moved =
        after.status !== order.status ||
        (result.action.startsWith('carrier_return_') && result.action !== 'carrier_return_failed');
      await this.audit.logBestEffort(
        this.audit.fromPrincipal(user, {
          action: CATCH_UP_AUDIT_ACTION,
          resourceType: 'oms_order',
          resourceId: orderId,
          companyId: order.companyId,
          previousState: { status: order.status },
          newState: {
            status: after.status,
            carrierStatus: candidate.carrierStatus,
            pollEventId: candidate.poll.id,
            action: result.action,
            windowStart: since.toISOString(),
            note: CATCH_UP_NOTE,
          },
        }),
      );
      this.logger.log(`Catch-up order=${orderId} poll=${candidate.poll.id} action=${result.action} moved=${moved}`);
      return {
        orderId,
        orderNumber: order.orderNumber,
        outcome: moved ? 'applied' : 'recorded_only',
        action: result.action,
        message: moved
          ? 'Applied the carrier status.'
          : result.message || 'The carrier event was recorded; the order did not change. Check the order page.',
      };
    } finally {
      this.inFlight.delete(orderId);
    }
  }

  private parseSince(raw: string | undefined): Date {
    const since = raw ? new Date(raw) : new Date(NaN);
    if (Number.isNaN(since.getTime())) throw new BadRequestException('Give the time the release window started.');
    const now = Date.now();
    if (since.getTime() > now + 60_000) throw new BadRequestException('The window start cannot be in the future.');
    if (since.getTime() < now - MAX_WINDOW_DAYS * 86_400_000) {
      throw new BadRequestException(`The window start must be within the last ${MAX_WINDOW_DAYS} days.`);
    }
    return since;
  }

  /** The newest store-only poll per live (not superseded) shipment since `since`, with its decision. */
  private async loadCandidates(since: Date, orderId?: string): Promise<Candidate[]> {
    const polls = await this.prisma.carrierShipmentEvent.findMany({
      where: {
        sourceType: 'poll',
        status: ROW_STATUS_STORE_ONLY,
        createdAt: { gte: since },
        carrierShipment: {
          ...ACTIVE_CARRIER_SHIPMENT_WHERE,
          ...(orderId ? { outboundOrder: { omsOrder: { id: orderId } } } : {}),
        },
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_POLL_ROWS,
      select: {
        id: true,
        carrierShipmentId: true,
        providerCode: true,
        awb: true,
        externalEventId: true,
        eventType: true,
        normalizedStatus: true,
        originalCarrierStatus: true,
        eventDescription: true,
        eventTimestamp: true,
        locationText: true,
        payload: true,
        createdAt: true,
      },
    });
    const newest = new Map<string, PollRow>();
    for (const p of polls) {
      if (p.carrierShipmentId && !newest.has(p.carrierShipmentId)) newest.set(p.carrierShipmentId, p);
    }
    if (newest.size === 0) return [];

    const shipments = await this.prisma.carrierShipment.findMany({
      where: { id: { in: [...newest.keys()] } },
      select: {
        id: true,
        providerCode: true,
        externalAwb: true,
        trackingNumber: true,
        provider: { select: { name: true } },
        outboundOrder: {
          select: {
            status: true,
            omsOrder: {
              select: {
                id: true,
                orderNumber: true,
                companyId: true,
                status: true,
                codStatus: true,
                carrierUpdatesDisabledAt: true,
                codRecord: { select: { status: true } },
              },
            },
          },
        },
      },
    });
    // The webhook path reads the switch by the event's carrier code (FIN-0220); no row = on.
    const codes = [...new Set([...newest.values()].map((p) => p.providerCode))];
    const switches = await this.prisma.shippingProvider.findMany({
      where: { code: { in: codes } },
      select: { code: true, webhooksEnabled: true },
    });
    const switchedOff = new Set(switches.filter((s) => s.webhooksEnabled === false).map((s) => s.code));

    const out: Candidate[] = [];
    for (const s of shipments) {
      const order = s.outboundOrder?.omsOrder;
      const poll = newest.get(s.id);
      if (!order || !poll) continue;
      const carrierStatus = catchUpCarrierStatus(poll.providerCode, poll.normalizedStatus, poll.originalCarrierStatus);
      const decision = decideCatchUp(
        {
          orderStatus: order.status,
          outboundStatus: s.outboundOrder?.status ?? null,
          carrierUpdatesDisabled: Boolean(order.carrierUpdatesDisabledAt),
          carrierWebhooksEnabled: !switchedOff.has(poll.providerCode),
          codRecordStatus: order.codRecord?.status ?? null,
          codStatus: order.codStatus ?? null,
        },
        carrierStatus,
      );
      out.push({
        poll,
        carrierStatus,
        decision,
        order: { id: order.id, orderNumber: order.orderNumber, companyId: order.companyId, status: order.status },
        awb: poll.awb || s.trackingNumber || s.externalAwb || null,
        carrierName: s.provider?.name ?? null,
      });
    }
    return out;
  }

  private toRow(c: Candidate): CatchUpRow {
    const blocked = c.decision.kind === 'blocked' ? c.decision.reason : null;
    const label = movementLabel(null, null, c.carrierStatus);
    return {
      orderId: c.order.id,
      orderNumber: c.order.orderNumber,
      companyId: c.order.companyId,
      carrierCode: c.poll.providerCode,
      carrierName: c.carrierName,
      awb: c.awb,
      orderStatus: c.order.status,
      carrierStatus: c.carrierStatus,
      carrierLabelAr: label.ar,
      carrierLabelEn: label.en,
      carrierRawStatus: c.poll.originalCarrierStatus ?? c.poll.eventType,
      carrierText: c.poll.eventDescription,
      eventAt: c.poll.eventTimestamp?.toISOString() ?? null,
      polledAt: c.poll.createdAt.toISOString(),
      eventId: c.poll.id,
      canApply: c.decision.kind === 'apply',
      blockedReason: blocked,
      blockedMessage: blocked ? CATCH_UP_BLOCK_MESSAGE[blocked] : null,
    };
  }

  /** The stored poll as the event a webhook would have delivered, read with the shared mapping. */
  private toTrackingEvent(c: Candidate): NormalizedTrackingEvent {
    const p = c.poll;
    const status = c.carrierStatus;
    return {
      providerCode: p.providerCode,
      externalEventId: p.externalEventId ?? undefined,
      awb: (p.awb || c.awb || '').trim(),
      eventType: p.eventType,
      normalizedStatus: status,
      carrierReturnStage:
        status === 'return_created' || status === 'returning_to_sender' || status === 'returned_to_sender'
          ? status
          : undefined,
      originalCarrierStatus: p.originalCarrierStatus ?? undefined,
      eventDescription: p.eventDescription ?? undefined,
      timestamp: p.eventTimestamp ?? p.createdAt,
      locationText: p.locationText ?? undefined,
      sourceType: 'release_catch_up',
      isCarrierEvent: true,
      rawPayload: p.payload,
    };
  }
}
