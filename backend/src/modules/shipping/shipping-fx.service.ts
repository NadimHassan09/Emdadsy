import { BadRequestException, Injectable } from '@nestjs/common';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';

/**
 * USD/SYP rate settings: manual only (FIN-0221, D-023, D-061).
 *
 * The automatic exchange-rate module is retired: nothing fetches a rate from the internet, there is no
 * custom source and no refresh. Every SYP conversion uses the rate a super admin entered. A rate that was
 * fetched automatically before the retirement stays readable as history (`retiredAutomaticRate`) but is
 * never used for a conversion. `fx-source.ts` and `fx-custom-config.ts` are no longer imported by the app.
 */
export type FxSettingsView = {
  mode: 'manual';
  direction: '1 USD = R SYP';
  manualRate: number | null;
  activeRate: number | null;
  activeSource: 'manual' | null;
  lastSuccessfulAt: string | null;
  /** A manual rate never goes stale; kept for older readers. */
  stale: false;
  usable: boolean;
  /** The last automatically fetched rate before FIN-0221, read-only history; never used. */
  retiredAutomaticRate: { rate: number; at: string | null; source: string | null } | null;
  updatedAt: string | null;
};

type Actor = { id: string; email?: string | null; role?: string | null; fullName?: string | null };

@Injectable()
export class ShippingFxService {
  static readonly ROW_ID = 'default';

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  async getSettings(): Promise<FxSettingsView> {
    const row = await this.prisma.shippingFxSettings.findUnique({
      where: { id: ShippingFxService.ROW_ID },
    });
    return this.toView(row);
  }

  async saveManual(rate: number, user: Actor) {
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new BadRequestException('Enter a positive USD to SYP rate.');
    }
    const previous = await this.prisma.shippingFxSettings.findUnique({
      where: { id: ShippingFxService.ROW_ID },
    });
    const row = await this.prisma.shippingFxSettings.upsert({
      where: { id: ShippingFxService.ROW_ID },
      create: {
        id: ShippingFxService.ROW_ID,
        mode: 'manual',
        manualRate: rate,
        updatedByUserId: user.id,
        lastError: null,
      },
      update: {
        mode: 'manual',
        manualRate: rate,
        updatedByUserId: user.id,
        lastError: null,
      },
    });
    await this.audit.logBestEffort({
      actorId: user.id,
      actorEmail: user.email || `user-${user.id}@unknown.local`,
      actorName: user.fullName || user.email || user.id,
      actorRole: user.role || 'admin',
      action: 'shipping_fx_manual',
      resourceType: 'shipping_fx_settings',
      resourceId: ShippingFxService.ROW_ID,
      previousState: previous ? { mode: previous.mode, manualRate: previous.manualRate?.toString() } : null,
      newState: { mode: 'manual', manualRate: rate, direction: '1 USD = R SYP' },
    });
    return this.toView(row);
  }

  /** Rate allowed for a COD conversion: the admin's manual rate, or null when none is entered. */
  async usableRate(): Promise<{ rate: number; source: string; at: string } | null> {
    const view = await this.getSettings();
    if (!view.usable || view.activeRate == null || !view.activeSource || !view.lastSuccessfulAt) {
      return null;
    }
    return { rate: view.activeRate, source: view.activeSource, at: view.lastSuccessfulAt };
  }

  private toView(row: {
    manualRate: { toString(): string } | null;
    autoSource: string | null;
    lastAutoRate: { toString(): string } | null;
    lastAutoAt: Date | null;
    updatedAt: Date;
  } | null): FxSettingsView {
    const manual = row?.manualRate != null ? Number(row.manualRate) : null;
    const usable = manual != null && Number.isFinite(manual) && manual > 0;
    const auto = row?.lastAutoRate != null ? Number(row.lastAutoRate) : null;
    return {
      mode: 'manual',
      direction: '1 USD = R SYP',
      manualRate: usable ? manual : null,
      activeRate: usable ? manual : null,
      activeSource: usable ? 'manual' : null,
      lastSuccessfulAt: usable ? row?.updatedAt?.toISOString() ?? null : null,
      stale: false,
      usable,
      retiredAutomaticRate:
        auto != null && Number.isFinite(auto) && auto > 0
          ? { rate: auto, at: row?.lastAutoAt?.toISOString() ?? null, source: row?.autoSource ?? null }
          : null,
      updatedAt: row?.updatedAt?.toISOString() ?? null,
    };
  }
}
