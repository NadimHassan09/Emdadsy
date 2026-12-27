/**
 * FIN-0221 (D-023, D-061): the automatic exchange-rate module is retired. No rate is fetched from the
 * internet; every SYP conversion uses the rate an admin entered; an old automatic rate stays readable
 * as history but is never used.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { readManagedUsdToSypRate } from '../financial/account-currency';
import { ShippingController } from './shipping.controller';
import { ShippingFxService } from './shipping-fx.service';

const OLD = new Date('2026-01-01T00:00:00Z');

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'default',
    mode: 'automatic',
    manualRate: null,
    autoSource: 'fawazahmed0-currency-api',
    lastAutoRate: new Prisma.Decimal(13000),
    lastAutoAt: OLD,
    lastError: null,
    refreshHours: 6,
    staleHours: 24,
    minChangePercent: new Prisma.Decimal(0.5),
    updatedByUserId: null,
    updatedAt: OLD,
    ...over,
  };
}

function service(stored: ReturnType<typeof row> | null) {
  const prisma = {
    shippingFxSettings: {
      findUnique: jest.fn(async () => stored),
      findFirst: jest.fn(async () => stored),
      update: jest.fn(),
      upsert: jest.fn(async () => stored),
    },
  };
  const svc = new ShippingFxService(prisma as never, { logBestEffort: jest.fn() } as never);
  const fetchImpl = jest.fn();
  (svc as unknown as { fetchImpl: unknown }).fetchImpl = fetchImpl;
  return { svc, prisma, fetchImpl };
}

describe('FIN-0221 automatic exchange rate retired', () => {
  const realFetch = global.fetch;
  let globalFetch: jest.Mock;
  beforeEach(() => {
    globalFetch = jest.fn();
    global.fetch = globalFetch as never;
  });
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('FIN-0221 reading the settings never fetches a rate, even for an old automatic row', async () => {
    const { svc, prisma, fetchImpl } = service(row());
    const view = await svc.getSettings();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(globalFetch).not.toHaveBeenCalled();
    expect(prisma.shippingFxSettings.update).not.toHaveBeenCalled();
    expect(view.mode).toBe('manual');
    expect(view.activeRate).toBeNull();
    expect(view.usable).toBe(false);
    // History stays readable.
    expect(view.retiredAutomaticRate).toEqual({ rate: 13000, at: OLD.toISOString(), source: 'fawazahmed0-currency-api' });
  });

  it('FIN-0221 conversions use the rate an admin entered, never the last automatic rate', async () => {
    expect(await service(row()).svc.usableRate()).toBeNull();
    const manual = await service(row({ manualRate: new Prisma.Decimal(12000) })).svc.usableRate();
    expect(manual).toEqual({ rate: 12000, source: 'manual', at: OLD.toISOString() });

    const prisma = (stored: unknown) => ({ shippingFxSettings: { findFirst: async () => stored } }) as never;
    expect(await readManagedUsdToSypRate(prisma(row()))).toBeNull();
    expect(await readManagedUsdToSypRate(prisma(row({ manualRate: new Prisma.Decimal(12000) })))).toEqual({
      rate: 12000,
      source: 'manual',
    });
  });

  it('FIN-0221 switching to automatic is refused and the source test endpoint is gone', async () => {
    const fx = { saveThresholds: jest.fn(), saveManual: jest.fn() };
    const admin = { id: 'u', role: 'super_admin' };
    await expect(
      (ShippingController.prototype.saveFx as (...a: unknown[]) => Promise<unknown>).call(
        { fx },
        { mode: 'automatic' },
        admin,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fx.saveThresholds).not.toHaveBeenCalled();
    expect((ShippingController.prototype as unknown as Record<string, unknown>).testFxSource).toBeUndefined();
    expect((ShippingFxService.prototype as unknown as Record<string, unknown>).saveAutomatic).toBeUndefined();
    expect((ShippingFxService.prototype as unknown as Record<string, unknown>).testSource).toBeUndefined();
  });

  it('FIN-0221 no application code imports the retired rate fetchers', () => {
    const root = join(__dirname, '..', '..');
    const retired = /from '\.{1,2}\/(?:[\w./-]*\/)?(fx-source|fx-custom-config)'/;
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          walk(path);
        } else if (/\.ts$/.test(name) && !/\.spec\.ts$/.test(name) && !/^(fx-source|fx-custom-config)\.ts$/.test(name)) {
          // `readJsonPath` only finds a place in an answer; it fetches nothing (the new lira's own rate API uses it).
          const code = readFileSync(path, 'utf8').replace("import { readJsonPath } from '../shipping/fx-custom-config';", '');
          if (retired.test(code)) offenders.push(relative(root, path));
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
