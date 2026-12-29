import { DEMO_SETS, demoRefusal } from './lira-demo';

describe('D-171 practice orders', () => {
  it('runs only on a demo', () => {
    expect(demoRefusal({ SEED_DEMO_DATA: 'true', NODE_ENV: 'development' })).toBeNull();
    expect(demoRefusal({ SEED_DEMO_DATA: 'true', NODE_ENV: 'production' })).toMatch(/production/);
    expect(demoRefusal({ SEED_DEMO_DATA: 'false' })).toMatch(/not a demo/);
    expect(demoRefusal({})).toMatch(/not a demo/);
  });

  it('the mixed set: 6,500 lira on 5 orders, 90 dollars on 3, one prepaid lira order, one old row', () => {
    const of = (currency: string) => DEMO_SETS.mixed.filter((o) => o.currency === currency);
    const sum = (rows: { cod: string | null }[]) => rows.reduce((s, r) => s + Number(r.cod ?? 0), 0);
    expect([of('SYP_NEW').length, of('SYP_NEW').filter((o) => o.cod === null).length, sum(of('SYP_NEW'))]).toEqual([6, 1, 6500]);
    expect([of('USD').length, sum(of('USD')), of('SYP').length]).toEqual([3, 90, 1]);
  });
});
