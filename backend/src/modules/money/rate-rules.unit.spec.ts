/** New lira, task A1: which typed rates are accepted, and when a person is asked "is this right?". */
import { isBigChange, parseTypedRate } from './rate-rules';

const codeOf = (v: unknown) => {
  try {
    return parseTypedRate(v as string).toString();
  } catch (err) {
    return (err as { getResponse(): { code: string } }).getResponse().code;
  }
};

describe('(A1) a typed rate', () => {
  it.each([
    ['138.50', '138.5'],
    [' 145 ', '145'],
    ['20', '20'],
    ['2000', '2000'],
    ['138.1234', '138.1234'],
  ])('accepts %s', (typed, rate) => expect(codeOf(typed)).toBe(rate));

  it.each(['13850', '19.99', '2001', '2000.01', '-5', '0', '', ' ', 'abc', '١٣٨', '1e2', '138,5', '0x90', '138.12345', 'Infinity', null, undefined, 138, {}])(
    'refuses %p',
    (typed) => expect(codeOf(typed)).toBe('RATE_RANGE'),
  );

  it('says the limits in both languages', () => {
    try {
      parseTypedRate('13850');
    } catch (err) {
      expect((err as Error).message).toContain('Between 20 and 2,000 SYP for one dollar');
      expect((err as Error).message).toContain('بين 20 و \u20662,000 SYP\u2069');
    }
  });

  it('asks above 25% in both directions, not at 25%', () => {
    expect(isBigChange('138.5', '185')).toBe(true);
    expect(isBigChange('185', '138.5')).toBe(true);
    expect(isBigChange('100', '125')).toBe(false);
    expect(isBigChange('100', '75')).toBe(false);
    expect(isBigChange('100', '125.01')).toBe(true);
    expect(isBigChange('122.5', '135')).toBe(false);
    expect(isBigChange(null, '138.5')).toBe(false);
  });
});
