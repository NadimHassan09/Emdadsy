/** Mandatory default regional shipping-fee template (C2, C3, C4, C9). */
import { feature } from '../../test-support/feature';

const tpl = () => feature<any>('modules/shipping/shipping-fee-default-template');

const GOVERNORATES = [
  'حلب',
  'دمشق',
  'ريف دمشق',
  'حمص',
  'حماة',
  'إدلب',
  'اللاذقية',
  'طرطوس',
  'درعا',
  'السويداء',
  'القنيطرة',
  'دير الزور',
  'الرقة',
  'الحسكة',
];

describe('C3 governorate names', () => {
  it('spelling variants resolve to one governorate', () => {
    const n = tpl().normalizeGovernorate;
    expect(n('ادلب')).toBe(n('إدلب'));
    expect(n('حماه')).toBe(n('حماة'));
    expect(n('  حلب ')).toBe(n('حلب'));
  });

  it('the supported list has the 14 governorates', () => {
    expect([...tpl().SUPPORTED_GOVERNORATES].map(tpl().normalizeGovernorate).sort()).toEqual(
      GOVERNORATES.map(tpl().normalizeGovernorate).sort(),
    );
  });
});

describe('C2 building the default prices from data', () => {
  it('every governorate gets a price; none is missing', () => {
    const prices = tpl().buildDefaultTemplatePrices({ ownerBaseUsd: '3.50', evidence: [] });
    for (const g of GOVERNORATES) expect(prices[tpl().normalizeGovernorate(g)]).toBeDefined();
  });

  it("the owner's own configured base is the starting price", () => {
    const prices = tpl().buildDefaultTemplatePrices({ ownerBaseUsd: '3.50', evidence: [] });
    expect(prices[tpl().normalizeGovernorate('دمشق')]).toBe('3.50');
  });

  it('a governorate whose carrier quotes exceed the base is raised so it is not a loss', () => {
    const evidence = [
      { governorate: 'الحسكة', carrierCostUsd: '3.30' },
      { governorate: 'الحسكة', carrierCostUsd: '4.00' },
      { governorate: 'الحسكة', carrierCostUsd: '3.40' },
    ];
    const prices = tpl().buildDefaultTemplatePrices({ ownerBaseUsd: '3.50', evidence });
    expect(Number(prices[tpl().normalizeGovernorate('الحسكة')])).toBeGreaterThan(4.0);
    expect(prices[tpl().normalizeGovernorate('حلب')]).toBe('3.50');
  });

  it('a single outlier quote does not move the price (needs at least 3 quotes)', () => {
    const prices = tpl().buildDefaultTemplatePrices({ ownerBaseUsd: '3.50', evidence: [{ governorate: 'حماة', carrierCostUsd: '7.00' }] });
    expect(prices[tpl().normalizeGovernorate('حماة')]).toBe('3.50');
  });

  it('prices are not one flat value when evidence differs', () => {
    const evidence = ['4.00', '4.20', '4.10'].map((c) => ({ governorate: 'الحسكة', carrierCostUsd: c }));
    const prices = Object.values(tpl().buildDefaultTemplatePrices({ ownerBaseUsd: '3.50', evidence }));
    expect(new Set(prices).size).toBeGreaterThan(1);
  });
});

describe('C4 resolving a destination', () => {
  const template = () => tpl().buildDefaultTemplatePrices({ ownerBaseUsd: '3.50', evidence: [] });

  it('a known governorate resolves to its price', () => {
    expect(tpl().resolveDefaultFee(template(), { governorate: 'ادلب' })).toBe('3.50');
  });

  it('an unknown destination throws a clear error and never returns 0', () => {
    const t = tpl();
    const prices = template();
    expect(() => t.resolveDefaultFee(prices, { governorate: 'Narnia' })).toThrow(/destination/i);
    expect(() => t.resolveDefaultFee(prices, { governorate: '' })).toThrow(/destination/i);
  });
});
