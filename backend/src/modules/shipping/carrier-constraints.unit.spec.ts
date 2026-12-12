import { carrierConstraintViolation } from './carrier-constraints';

describe('carrierConstraintViolation', () => {
  it('blocks Karam above 10 kg', () => {
    expect(carrierConstraintViolation({ serviceName: 'Karam', weightKg: 12 })).toMatch(/10 kg/);
  });

  it('allows Karam at exactly 10 kg', () => {
    expect(carrierConstraintViolation({ serviceName: 'Karam', weightKg: 10 })).toBeNull();
  });

  it('checks the heaviest carton too', () => {
    expect(
      carrierConstraintViolation({ serviceName: 'Karam', weightKg: 8, maxPartWeightKg: 11 }),
    ).not.toBeNull();
  });

  it('blocks Mersal only for explicit SYP COD', () => {
    const base = { serviceName: 'Mersal', codAmount: 100000, codCurrency: 'SYP' };
    expect(carrierConstraintViolation({ ...base, collectionMode: 'explicit' })).toMatch(/USD only/);
    expect(carrierConstraintViolation({ ...base, collectionMode: 'all' })).toBeNull();
    expect(
      carrierConstraintViolation({ ...base, collectionMode: 'explicit', codCurrency: 'USD' }),
    ).toBeNull();
    expect(
      carrierConstraintViolation({ ...base, collectionMode: 'explicit', codAmount: 0 }),
    ).toBeNull();
  });

  // Owner 2026-12-12: Sena's merchant dashboard shows the account currency USD; SYP COD is refused.
  it('allows Sena USD COD and blocks SYP COD (both pounds)', () => {
    const base = { serviceName: 'شركة سينا - المركز الرئيسي', codAmount: 20, collectionMode: 'explicit' as const };
    expect(carrierConstraintViolation({ ...base, codCurrency: 'USD' })).toBeNull();
    expect(carrierConstraintViolation({ ...base, codCurrency: 'SYP' })).toMatch(/USD only/);
    expect(carrierConstraintViolation({ ...base, codCurrency: 'SYP_NEW' })).toMatch(/USD only/);
  });

  it('ignores couriers without documented limits', () => {
    expect(carrierConstraintViolation({ serviceName: 'TARABUT', weightKg: 500 })).toBeNull();
  });
});
