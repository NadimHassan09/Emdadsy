import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { mayCollectLira } from './carrier-money';
import { REMOVED_MOVEMENT_ROW_STATUS } from './movement-entries';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { RealtimeService } from '../realtime/realtime.service';
import {
  CLASSIFICATION_REASON_TEXT,
  CarrierEventClassificationReason,
} from './carrier-event-classification';
import {
  CARRIER_UPDATES_REASON_MAX,
  CARRIER_UPDATES_REASON_MIN,
  COD_STATUSES_BLOCKING_CARRIER_UPDATES,
  canRoleSwitchCarrierUpdates,
  disableCarrierUpdatesInTx,
} from './carrier-updates-switch';

type Tx = Prisma.TransactionClient;

export type CarrierEventRow = {
  id: string;
  at: string;
  receivedAt: string;
  providerCode: string;
  carrierStatus: string;
  description: string | null;
  normalizedStatus: string | null;
  classification: string | null;
  classificationReason: string | null;
  classificationText: string | null;
  /** processed, ignored_updates_disabled, recorded_order_cancelled, ignored_superseded, ... */
  recordStatus: string;
  /** Received while carrier updates were stopped (shown, never replayed). */
  missedWhileStopped: boolean;
  needsReview: boolean;
  reviewedAt: string | null;
  reviewedBy: string | null;
  source: string | null;
};

/**
 * Milestone 6 (D-016, D-023): the admin order page's carrier events: every event received for the
 * order with its classification, the "stop carrier updates" switch (FIN-0209) and staff flags.
 */
@Injectable()
export class CarrierEventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
  ) {}

  async list(orderId: string, user: AuthPrincipal) {
    return withTenantRls(this.prisma, user, async (tx) => {
      const order = await this.findOrder(tx, orderId, user);
      const shipmentIds = order.outboundOrderId
        ? (
            await tx.carrierShipment.findMany({
              where: { outboundOrderId: order.outboundOrderId },
              select: { id: true },
            })
          ).map((s) => s.id)
        : [];
      const [events, cod, disabler] = await Promise.all([
        tx.carrierShipmentEvent.findMany({
          where: {
            status: { not: REMOVED_MOVEMENT_ROW_STATUS },
            OR: [
              { omsOrderId: order.id },
              ...(shipmentIds.length ? [{ carrierShipmentId: { in: shipmentIds } }] : []),
            ],
          },
          orderBy: { createdAt: 'desc' },
          take: 200,
        }),
        tx.codRecord.findUnique({ where: { omsOrderId: order.id }, select: { status: true } }),
        order.carrierUpdatesDisabledBy
          ? tx.user.findUnique({ where: { id: order.carrierUpdatesDisabledBy }, select: { fullName: true, email: true } })
          : Promise.resolve(null),
      ]);
      const codBlocks =
        !!cod && (COD_STATUSES_BLOCKING_CARRIER_UPDATES as readonly string[]).includes(String(cod.status));
      const rows: CarrierEventRow[] = events.map((e) => ({
        id: e.id,
        at: (e.eventTimestamp ?? e.processedAt ?? e.createdAt).toISOString(),
        receivedAt: e.createdAt.toISOString(),
        providerCode: e.providerCode,
        carrierStatus: e.originalCarrierStatus || e.eventType,
        description: e.eventDescription,
        normalizedStatus: e.normalizedStatus,
        classification: e.classification,
        classificationReason: e.classificationReason,
        classificationText: e.classificationReason
          ? (CLASSIFICATION_REASON_TEXT[e.classificationReason as CarrierEventClassificationReason] ?? null)
          : null,
        recordStatus: e.status,
        // M1-01b: also events received while the carrier's webhook switch was off (stored, never applied).
        missedWhileStopped: e.status === 'ignored_updates_disabled' || e.status === 'ignored_carrier_disabled',
        needsReview: e.needsReview,
        reviewedAt: e.reviewedAt ? e.reviewedAt.toISOString() : null,
        reviewedBy: e.reviewedBy,
        source: e.sourceType,
      }));
      return {
        orderId: order.id,
        orderNumber: order.orderNumber,
        updates: {
          enabled: !order.carrierUpdatesDisabledAt,
          disabledAt: order.carrierUpdatesDisabledAt ? order.carrierUpdatesDisabledAt.toISOString() : null,
          disabledBy: order.carrierUpdatesDisabledBy,
          disabledByName: disabler ? disabler.fullName || disabler.email : null,
          reason: order.carrierUpdatesDisabledReason,
          automatic: order.carrierUpdatesDisabledAuto,
          canSwitch: canRoleSwitchCarrierUpdates(user.role),
          reenableBlockedReason: codBlocks
            ? `The COD is ${cod!.status}, so carrier updates stay stopped (D-023).`
            : null,
          missedCount: rows.filter((r) => r.missedWhileStopped).length,
        },
        openFlags: rows.filter((r) => r.needsReview && !r.reviewedAt).length,
        events: rows,
      };
    });
  }

  /** FIN-0209: stop or restart carrier updates for one order (super_admin, wh_manager; reason required). */
  async setUpdates(orderId: string, user: AuthPrincipal, body: { enabled?: unknown; reason?: unknown }) {
    if (!canRoleSwitchCarrierUpdates(user.role)) {
      throw new ForbiddenException('Only a super admin or a warehouse manager can stop or restart carrier updates.');
    }
    if (typeof body?.enabled !== 'boolean') {
      throw new BadRequestException('Say whether carrier updates should be on or off.');
    }
    const enabled = body.enabled;
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < CARRIER_UPDATES_REASON_MIN) {
      throw new BadRequestException(`Give a reason (at least ${CARRIER_UPDATES_REASON_MIN} characters).`);
    }
    if (reason.length > CARRIER_UPDATES_REASON_MAX) {
      throw new BadRequestException(`The reason is too long (at most ${CARRIER_UPDATES_REASON_MAX} characters).`);
    }

    const result = await withTenantRls(this.prisma, user, async (tx) => {
      const found = await this.findOrder(tx, orderId, user);
      await tx.$queryRaw`SELECT id FROM oms_orders WHERE id = ${found.id}::uuid FOR UPDATE`;
      const order = await tx.omsOrder.findUniqueOrThrow({ where: { id: found.id } });
      const wasEnabled = !order.carrierUpdatesDisabledAt;
      if (wasEnabled === enabled) {
        return { changed: false, companyId: order.companyId, status: String(order.status) };
      }
      if (!enabled) {
        await disableCarrierUpdatesInTx(tx, { omsOrderId: order.id, actorId: user.id, reason, automatic: false });
      } else {
        const cod = await tx.codRecord.findUnique({ where: { omsOrderId: order.id }, select: { status: true } });
        if (cod && (COD_STATUSES_BLOCKING_CARRIER_UPDATES as readonly string[]).includes(String(cod.status))) {
          throw new InvalidStateException(
            `Carrier updates cannot be restarted: the COD is ${cod.status} (D-023). Move the COD back to Pending first if the delivery is really in doubt.`,
          );
        }
        await tx.omsOrder.update({
          where: { id: order.id },
          data: {
            carrierUpdatesDisabledAt: null,
            carrierUpdatesDisabledBy: null,
            carrierUpdatesDisabledReason: null,
            carrierUpdatesDisabledAuto: false,
          },
        });
        await tx.omsOrderEvent.create({
          data: {
            omsOrderId: order.id,
            companyId: order.companyId,
            eventType: 'carrier.updates_enabled',
            createdBy: user.id,
            payload: {
              reason,
              previousReason: order.carrierUpdatesDisabledReason,
              previousDisabledAt: order.carrierUpdatesDisabledAt?.toISOString() ?? null,
              // Events received while stopped are kept and shown; they are not replayed.
              replayed: false,
            },
          },
        });
      }
      await this.audit.logTx(
        tx,
        this.audit.fromPrincipal(user, {
          action: enabled ? 'OMS_CARRIER_UPDATES_ENABLED' : 'OMS_CARRIER_UPDATES_DISABLED',
          resourceType: 'oms_order',
          resourceId: order.id,
          companyId: order.companyId,
          previousState: {
            enabled: wasEnabled,
            reason: order.carrierUpdatesDisabledReason,
            automatic: order.carrierUpdatesDisabledAuto,
          },
          newState: { enabled, reason },
        }),
      );
      return { changed: true, companyId: order.companyId, status: String(order.status) };
    });

    if (result.changed) {
      this.realtime.emitOmsOrderEvent(result.companyId, {
        orderId,
        status: result.status,
        event: enabled ? 'carrier.updates_enabled' : 'carrier.updates_disabled',
      });
    }
    return { ok: true, enabled, changed: result.changed };
  }

  /**
   * M1-01b (FIN-0220, D-023): the per-carrier "Webhook updates" switch (super_admin, wh_manager; reason
   * 3 to 500 characters; audited). While off, the carrier's webhooks are stored in the movement log
   * but never applied. Turning it back on does not replay the events received while it was off.
   */
  async setProviderWebhooks(code: string, user: AuthPrincipal, body: { enabled?: unknown; reason?: unknown }) {
    if (!canRoleSwitchCarrierUpdates(user.role)) {
      throw new ForbiddenException('Only a super admin or a warehouse manager can switch webhook updates for a carrier.');
    }
    if (typeof body?.enabled !== 'boolean') {
      throw new BadRequestException('Say whether webhook updates should be on or off.');
    }
    const enabled = body.enabled;
    const reason = this.checkedReason(body.reason);
    const providerCode = String(code ?? '').trim().toUpperCase();
    const provider = await this.prisma.shippingProvider.findUnique({ where: { code: providerCode } });
    if (!provider) throw new NotFoundException(`Shipping provider "${providerCode}" not found.`);

    const changed = provider.webhooksEnabled !== enabled;
    if (changed) {
      await this.prisma.$transaction(async (tx) => {
        await tx.shippingProvider.update({
          where: { id: provider.id },
          data: { webhooksEnabled: enabled },
        });
        await this.audit.logTx(
          tx,
          this.audit.fromPrincipal(user, {
            action: enabled ? 'SHIPPING_PROVIDER_WEBHOOKS_ENABLED' : 'SHIPPING_PROVIDER_WEBHOOKS_DISABLED',
            resourceType: 'shipping_provider',
            resourceId: provider.id,
            previousState: { webhooksEnabled: provider.webhooksEnabled },
            // Events received while it was off are kept and shown; they are never replayed.
            newState: { webhooksEnabled: enabled, reason, providerCode: provider.code, replayed: false },
          }),
        );
      });
    }
    return { ok: true, code: provider.code, enabled, changed };
  }

  /**
   * D-168: "May collect lira" on a carrier's card. Super admin only, with a reason, audited. Off is also the
   * emergency brake: the next lira COD for this carrier is refused before any call to it.
   */
  async setProviderLiraCod(code: string, user: AuthPrincipal, body: { allowed?: unknown; reason?: unknown }) {
    if (user.role !== 'super_admin') {
      throw new ForbiddenException('Only a super admin can say whether a carrier may collect lira.');
    }
    if (typeof body?.allowed !== 'boolean') {
      throw new BadRequestException('Say whether collecting lira should be on or off.');
    }
    const allowed = body.allowed;
    const reason = this.checkedReason(body.reason);
    const providerCode = String(code ?? '').trim().toUpperCase();
    const provider = await this.prisma.shippingProvider.findUnique({ where: { code: providerCode } });
    if (!provider) throw new NotFoundException(`Shipping provider "${providerCode}" not found.`);
    const before = mayCollectLira(provider.code, provider.liraCodAllowed);
    if (before !== allowed) {
      await this.prisma.$transaction(async (tx) => {
        await tx.shippingProvider.update({ where: { id: provider.id }, data: { liraCodAllowed: allowed } });
        await this.audit.logTx(
          tx,
          this.audit.fromPrincipal(user, {
            action: allowed ? 'SHIPPING_PROVIDER_LIRA_COD_ON' : 'SHIPPING_PROVIDER_LIRA_COD_OFF',
            resourceType: 'shipping_provider',
            resourceId: provider.id,
            previousState: { liraCodAllowed: before },
            newState: { liraCodAllowed: allowed, reason, providerCode: provider.code },
          }),
        );
      });
    }
    return { ok: true, code: provider.code, allowed, changed: before !== allowed };
  }

  private checkedReason(value: unknown): string {
    const reason = typeof value === 'string' ? value.trim() : '';
    if (reason.length < CARRIER_UPDATES_REASON_MIN) {
      throw new BadRequestException(`Give a reason (at least ${CARRIER_UPDATES_REASON_MIN} characters).`);
    }
    if (reason.length > CARRIER_UPDATES_REASON_MAX) {
      throw new BadRequestException(`The reason is too long (at most ${CARRIER_UPDATES_REASON_MAX} characters).`);
    }
    return reason;
  }

  /** A staff member looked at a flagged carrier event (super_admin, wh_manager). */
  async review(orderId: string, eventId: string, user: AuthPrincipal, body: { note?: unknown }) {
    if (!canRoleSwitchCarrierUpdates(user.role)) {
      throw new ForbiddenException('Only a super admin or a warehouse manager can review carrier events.');
    }
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, CARRIER_UPDATES_REASON_MAX) : '';
    return withTenantRls(this.prisma, user, async (tx) => {
      const order = await this.findOrder(tx, orderId, user);
      const event = await tx.carrierShipmentEvent.findUnique({ where: { id: eventId } });
      if (!event || event.omsOrderId !== order.id) throw new NotFoundException('Carrier event not found on this order.');
      if (!event.needsReview) throw new InvalidStateException('This carrier event is not flagged.');
      if (event.reviewedAt) return { ok: true, alreadyReviewed: true };
      await tx.carrierShipmentEvent.update({
        where: { id: event.id },
        data: { reviewedAt: new Date(), reviewedBy: user.id },
      });
      await tx.omsOrderEvent.create({
        data: {
          omsOrderId: order.id,
          companyId: order.companyId,
          eventType: 'carrier.event_reviewed',
          createdBy: user.id,
          payload: { carrierEventId: event.id, carrierStatus: event.originalCarrierStatus, note: note || null },
        },
      });
      return { ok: true, alreadyReviewed: false };
    });
  }

  private async findOrder(tx: Tx, id: string, user: AuthPrincipal) {
    const order = await tx.omsOrder.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('OMS order not found.');
    this.companyAccess.validateResourceOwnership(user, order);
    return order;
  }
}
