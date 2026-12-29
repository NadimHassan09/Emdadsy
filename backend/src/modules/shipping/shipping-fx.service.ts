import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { FxRatesService } from '../money/fx-rates.service';

/**
 * The rate as older code reads it: OLD pounds for one dollar (13850 means 138.50), whether it was typed or read
 * from an API. D-161 (`modules/money`) decides it. A rate fetched automatically before FIN-0221 stays readable as
 * history (`retiredAutomaticRate`) and is never used for a conversion.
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

@Injectable()
export class ShippingFxService {
  static readonly ROW_ID = 'default';

  constructor(
    private readonly prisma: PrismaService,
    private readonly rates: FxRatesService,
  ) {}

  async getSettings(): Promise<FxSettingsView> {
    const row = await this.prisma.shippingFxSettings.findUnique({
      where: { id: ShippingFxService.ROW_ID },
    });
    return this.toView(row);
  }

  /**
   * The old way in, still used by an admin tab opened before D-161: it counts the OLD pound (13850 means 138.50).
   * The rate itself is saved by the one service that knows the rules.
   */
  async saveManual(oldPoundsPerUsd: number, user: AuthPrincipal): Promise<FxSettingsView> {
    await this.rates.saveManual(new Prisma.Decimal(oldPoundsPerUsd).div(100).toString(), user);
    return this.getSettings();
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
