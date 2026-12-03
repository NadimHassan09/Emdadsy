import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { groupWeightPolicy, quoteClientShippingRate, weightRuleFor } from './shipping-fee.calculator';
import { ShippingFeeService } from './shipping-fee.service';

const D = (v: string) => new Prisma.Decimal(v);
const GLOBAL = { baseWeightKg: D('10'), incrementKg: D('5'), incrementCharge: D('1') };

describe('Milestone 5: Shipping Fee Rates policy (FIN-0023, FIN-0024, FIN-0033)', () => {
  it('FIN-0023 a group with its own weight thresholds uses them; other groups use the global policy', () => {
    const custom = { areaCategory: 'rural', baseWeightKg: D('2'), incrementKg: D('1'), incrementCharge: D('0.5') };
    const rule = weightRuleFor(GLOBAL, custom);
    expect(rule).toEqual({ baseWeightKg: 2, incrementKg: 1, incrementCharge: 0.5, source: 'group' });
    // 4 kg: 2 kg included, 2 started steps of 1 kg at 0.5 each.
    expect(quoteClientShippingRate({ baseRate: 3, weightKg: 4, ...rule! }).amount).toBe(4);

    const regular = { areaCategory: 'region', baseWeightKg: null, incrementKg: null, incrementCharge: null };
    expect(weightRuleFor(GLOBAL, regular)).toEqual({ baseWeightKg: 10, incrementKg: 5, incrementCharge: 1, source: 'global' });
  });

  it('FIN-0023 a group keeps all three thresholds or none (then the global policy applies)', () => {
    expect(groupWeightPolicy({ baseWeightKg: 2, incrementKg: 1, incrementCharge: 0.5 })).toEqual({
      baseWeightKg: D('2'),
      incrementKg: D('1'),
      incrementCharge: D('0.5'),
    });
    expect(groupWeightPolicy({ baseWeightKg: null, incrementKg: null, incrementCharge: null })).toEqual({
      baseWeightKg: null,
      incrementKg: null,
      incrementCharge: null,
    });
    expect(() => groupWeightPolicy({ baseWeightKg: 2 })).toThrow(/all three/i);
    expect(() => groupWeightPolicy({ baseWeightKg: 0, incrementKg: 1, incrementCharge: 1 })).toThrow(/greater than zero/i);
  });

  it('FIN-0024 no weight policy at all gives no rule (never an invented 10 kg / 5 kg)', () => {
    const empty = { baseWeightKg: null, incrementKg: null, incrementCharge: null };
    expect(weightRuleFor(empty, { areaCategory: 'region', baseWeightKg: null, incrementKg: null, incrementCharge: null })).toBeNull();
    expect(weightRuleFor(null, null)).toBeNull();
  });

  it('FIN-0033 the shipping fee currency is USD only', async () => {
    const prisma = { shippingFeeSettings: { upsert: jest.fn(), update: jest.fn() } };
    const svc = new ShippingFeeService(prisma as never);
    await expect(
      svc.updateSettings({ currency: 'SYP', baseWeightKg: 1, incrementKg: 1, incrementCharge: 1 }, 'u-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.shippingFeeSettings.update).not.toHaveBeenCalled();
  });
});
