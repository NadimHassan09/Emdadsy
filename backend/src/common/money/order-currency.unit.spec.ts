import {
  codFeeInLira, currencyText, estimatedFee, feeInLira, isWholeLira, liraToUsd, outsideCode, parseOrderCurrency, storedCurrency,
} from './order-currency';

describe('D-160 money rules', () => {
  it.each([
    ['2.50', '138.50', '350'],
    ['2.60', '138.50', '360'],
    ['2.49', '138.55', '340'],
    ['0', '138.50', '0'],
    ['0.02', '138.50', '10'],
    ['2.50', '140', '350'],
    ['2.50', '150', '380'],
    ['1.00', '150', '150'],
    ['10', '50', '500'],
  ])('fee $%s at %s is %s lira', (usd, rate, lira) => {
    expect(feeInLira(usd, rate).toString()).toBe(lira);
  });

  it('takes the COD fee from the lira COD, to a whole lira', () => {
    expect(codFeeInLira('3000', '1').toString()).toBe('30');
    expect(codFeeInLira('3145', '1').toString()).toBe('31');
    expect(codFeeInLira('3150', '1').toString()).toBe('32');
  });

  it('takes 10% of 5,000 as 500 lira, worth $3.57 at 140 and $10 at 50', () => {
    const fee = codFeeInLira('5000', '10');
    expect(fee.toString()).toBe('500');
    expect(liraToUsd(fee, '140').toString()).toBe('3.57');
    expect(liraToUsd(fee, '50').toString()).toBe('10');
  });

  it('estimates with the rate of the day the order was created', () => {
    expect(String(estimatedFee('10', '50'))).toBe('500');
    expect(String(estimatedFee('4.00', '120'))).toBe('480');
    expect(estimatedFee('2.50', null)).toBeNull();
    expect(estimatedFee(null, '120')).toBeNull();
  });

  it('refuses to convert without a rate', () => {
    expect(() => feeInLira('2.50', '0')).toThrow(RangeError);
    expect(() => liraToUsd('350', '0')).toThrow(RangeError);
  });

  it('reads SYP as the new lira and never guesses anything else', () => {
    for (const v of ['SYP', ' syp ', 'SYP_NEW', 'ل.س']) expect(parseOrderCurrency(v)).toBe('SYP_NEW');
    for (const v of ['SYP_OLD', 'LS', '', null, undefined, 'EUR', 5]) expect(parseOrderCurrency(v)).toBeNull();
    expect(outsideCode('SYP_NEW')).toBe('SYP');
  });

  it('does not guess what an old row with the code SYP meant', () => {
    expect(storedCurrency(null)).toBe('USD');
    expect(storedCurrency('SYP')).toBeNull();
  });

  it('names currencies in full and knows whole lira', () => {
    expect(currencyText('SYP_NEW', 'ar')).toBe('ليرة سورية جديدة');
    expect(liraToUsd('350', '138.50').toString()).toBe('2.53');
    expect(isWholeLira('3000')).toBe(true);
    expect(isWholeLira('3000.5')).toBe(false);
  });
});
