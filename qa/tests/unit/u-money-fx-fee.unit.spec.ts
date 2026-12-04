import { test, expect } from '@playwright/test';
import { Prisma } from '../../../backend/node_modules/@prisma/client';
import { convertMoney, normalizeCurrency, allCurrencyValues, OLD_SYP_PER_NEW_SYP } from '../../../backend/src/common/money/currency';
import { convertMoney as feConvertMoney, formatMoney } from '../../../frontend/src/lib/money';
import { toAccountAmount } from '../../../backend/src/modules/financial/account-currency';
import { carrierPriceCurrency, carrierSypUnit } from '../../../backend/src/modules/shipping/carrier-currency';
import { ShippingFxService } from '../../../backend/src/modules/shipping/shipping-fx.service';
import {
  rateMovedEnough, hoursToMs, FX_FRESH_MS, FX_STALE_MS, FX_MIN_CHANGE_PERCENT, fetchUsdToSypRate,
} from '../../../backend/src/modules/shipping/fx-source';
import { fetchUsdToSypFromCustomApi, normalizeCustomRate } from '../../../backend/src/modules/shipping/fx-custom-config';
import {
  quoteClientShippingRate, countWeightIncrements, ShippingFeeValidationError,
} from '../../../backend/src/modules/shipping/shipping-fee.calculator';
import { ShippingFeeService } from '../../../backend/src/modules/shipping/shipping-fee.service';
import { getSyriaHierarchy, locationKey } from '../../../backend/src/modules/shipping/shipping-fee.locations';
import { note } from '../../lib/tags';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

test.describe('UT money / currency (2.1)', () => {
  test('[UT-MON-001] Decimal USD arithmetic is exact and rounds HALF_UP to 2 dp @blocking @P0', () => {
    note('C: Prisma.Decimal + billing roundMoney (ROUND_HALF_UP, 2 dp)', '0.1+0.2=0.3, 19.995->20.00, 1e-7->0.00, 1e12 exact', ['A-18 rounding mode (owner: 3 modes; default half-up)']);
    expect(D('0.1').plus('0.2').toString()).toBe('0.3');
    expect(D('19.995').toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2)).toBe('20.00');
    expect(D('1e-7').toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2)).toBe('0.00');
    expect(D('1000000000000').times('1.01').toFixed(2)).toBe('1010000000000.00');
    expect(D('10').minus('0.01').toFixed(2)).toBe('9.99');
    expect(D('2.675').times(3).toFixed(3)).toBe('8.025');
  });

  test('[UT-MON-002] invalid money inputs are rejected or surfaced, never silently stored as NaN @blocking @P0', () => {
    note('C: money util contract (never NaN stored)', 'frontend convertMoney(NaN)=null; Decimal("12,5") throws; backend convertMoney must not return a NaN Decimal');
    expect(feConvertMoney(NaN, 'USD', 'SYP', 14500)).toBeNull();
    expect(feConvertMoney(Infinity, 'USD', 'SYP', 14500)).toBeNull();
    expect(() => D('12,5')).toThrow();
    expect(() => D('')).toThrow();
    expect(() => D('١٢')).toThrow(); // Arabic digits are not parsed silently
    // Backend conversion must refuse a non-finite amount instead of propagating NaN.
    for (const bad of [NaN, Infinity]) {
      let out: Prisma.Decimal | null = null;
      try { out = convertMoney(bad, 'USD', 'SYP', 14500); } catch { out = null; }
      expect(out === null || out.isFinite(), `backend convertMoney(${bad}) returned ${out}`).toBeTruthy();
    }
  });

  test('[UT-MON-003] 1 new SYP = 100 old SYP, fixed, both directions, round trip exact @blocking @P0', () => {
    note('S: owner decisions Nov 2026 (redenomination 1:100 fixed, no rate needed)', '1 SYP_NEW -> 100 SYP and back, with or without an FX rate');
    expect(OLD_SYP_PER_NEW_SYP).toBe(100);
    for (const rate of [14500, null]) {
      const up = convertMoney(7, 'SYP_NEW', 'SYP', rate);
      expect(up, `backend new->old with rate=${rate}`).not.toBeNull();
      expect(up!.toDecimalPlaces(6).toString()).toBe('700');
      const down = convertMoney(700, 'SYP', 'SYP_NEW', rate);
      expect(down, `backend old->new with rate=${rate}`).not.toBeNull();
      expect(down!.toDecimalPlaces(6).toString()).toBe('7');
    }
    expect(feConvertMoney(7, 'SYP_NEW', 'SYP', null)).toBe(700);
    expect(feConvertMoney(700, 'SYP', 'SYP_NEW', null)).toBe(7);
  });

  test('[UT-MON-004] USD <-> new SYP with manual rates 130.01 and 120 (4-dp rate) @blocking @P0', () => {
    note('S: owner Nov (rate = pounds per USD)', 'USD x rate = new SYP; new SYP / rate = USD', ['rate unit: platform rate is stored as OLD SYP per USD (13001 = 130.01 new)']);
    for (const newRate of ['130.01', '120']) {
      const oldRate = Number(D(newRate).times(100).toString());
      const sypNew = convertMoney(2, 'USD', 'SYP_NEW', oldRate)!;
      expect(sypNew.toDecimalPlaces(4).toString()).toBe(D(newRate).times(2).toString());
      const back = convertMoney(sypNew, 'SYP_NEW', 'USD', oldRate)!;
      expect(back.toDecimalPlaces(4).toString()).toBe('2');
    }
    // 4-dp precision of the stored rate survives a Decimal round-trip
    expect(D('130.0100').toFixed(4)).toBe('130.0100');
    // Observation only: a rate typed directly in NEW pounds (130.01) is NOT detected by convertMoney.
    const viaNewTyped = convertMoney(1, 'USD', 'SYP_NEW', 130.01)!.toString();
    test.info().annotations.push({ type: 'observation', description: `convertMoney(1 USD->SYP_NEW, rate=130.01) = ${viaNewTyped} (treats rate as OLD SYP; carrier-currency.sypUnitOfRate would call it 'new'). Unit contract is implicit.` });
  });

  test('[UT-MON-005] client-facing amounts are USD; carrier amounts keep carrier currency/unit @blocking @P0', () => {
    note('S: owner #4/#5 + A-03 USD only; carrier is source of truth for SYP unit', 'account amounts USD; Sena/Babel bare SYP labelled SYP_NEW; unknown carrier stays SYP', ['carrier-currency.ts evidence table']);
    const usd = toAccountAmount('12.5', 'USD', null)!;
    expect(usd.amount.toFixed(2)).toBe('12.50');
    // SYP without a managed rate is refused, never guessed
    expect(toAccountAmount(1000, 'SYP', null)).toBeNull();
    const conv = toAccountAmount(14500, 'SYP', { rate: 14500, source: 'manual' })!;
    expect(conv.amount.toFixed(4)).toBe('1.0000');
    expect(carrierPriceCurrency('SENA_EXPRESS', 'SYP')).toBe('SYP_NEW');
    expect(carrierPriceCurrency('BABEL_EXPRESS', 'SYP')).toBe('SYP_NEW');
    expect(carrierPriceCurrency('SILA_SY', 'SYP')).toBe('SYP');
    expect(carrierPriceCurrency('SENA_EXPRESS', 'USD')).toBe('USD');
    expect(carrierSypUnit('NOPE')).toBeNull();
    const all = allCurrencyValues(14500, 'SYP', 14500);
    expect(all.USD!.toFixed(2)).toBe('1.00');
    expect(formatMoney(2.5, 'USD')).toBe('$2.50');
  });
});

test.describe('UT shipping-fx (2.1)', () => {
  const baseRow = (over: Record<string, unknown> = {}): any => ({
    id: 'default', mode: 'manual', manualRate: null, lastAutoRate: null, lastAutoAt: null,
    refreshHours: null, staleHours: null, minChangePercent: null, autoSource: null, lastError: null,
    updatedByUserId: null, updatedAt: new Date(), ...over,
  });
  function svc(row: any, fetchImpl?: typeof fetch) {
    const state = { row, updates: [] as any[] };
    const prisma: any = {
      shippingFxSettings: {
        findUnique: async () => state.row,
        update: async ({ data }: any) => { state.updates.push(data); state.row = { ...state.row, ...data }; return state.row; },
      },
    };
    const s = new ShippingFxService(prisma, {} as any);
    if (fetchImpl) s.fetchImpl = fetchImpl;
    return { s, state };
  }
  const okFetch = (rate: number, calls: string[] = []): typeof fetch =>
    (async (url: any) => { calls.push(String(url)); return { ok: true, status: 200, json: async () => ({ usd: { syp: rate } }) } as any; }) as any;

  test('[UT-FX-001] manual rate is the active rate; an old automatic rate is history only @blocking @P1', async () => {
    note('D: shipping-fx.service toView; FIN-0221 / D-061 retired the automatic module', 'manual -> activeRate = manualRate, source manual, no fetch; an automatic row uses the admin rate, the old automatic rate is read-only history');
    const calls: string[] = [];
    const { s } = svc(baseRow({ mode: 'manual', manualRate: 13500, lastAutoRate: 12000, lastAutoAt: new Date() }), okFetch(99999, calls));
    const v = await s.getSettings();
    expect(v.activeRate).toBe(13500);
    expect(v.activeSource).toBe('manual');
    expect(calls).toEqual([]);
    const { s: s2 } = svc(baseRow({ mode: 'automatic', manualRate: 13500, lastAutoRate: 12000, lastAutoAt: new Date(), refreshHours: 6 }), okFetch(99999, calls));
    const v2 = await s2.getSettings();
    expect(v2.activeRate).toBe(13500);
    expect(v2.retiredAutomaticRate?.rate).toBe(12000);
    expect(calls).toEqual([]);
  });

  test('[UT-FX-002] no automatic refresh, however old the stored rate (FIN-0221) @blocking @P1', async () => {
    note('D: getSettings/hoursToMs; FIN-0221 / D-061', 'helpers unchanged; reading the settings never makes an HTTP call', ['the automatic module is retired']);
    expect(FX_FRESH_MS).toBe(6 * 3600_000);
    expect(hoursToMs(2, FX_FRESH_MS)).toBe(2 * 3600_000);
    expect(hoursToMs(null, FX_FRESH_MS)).toBe(FX_FRESH_MS);
    const calls: string[] = [];
    const fresh = svc(baseRow({ mode: 'automatic', lastAutoRate: 13000, lastAutoAt: new Date(Date.now() - 3600_000), refreshHours: 6 }), okFetch(13100, calls));
    await fresh.s.getSettings();
    expect(calls.length).toBe(0);
    const old = svc(baseRow({ mode: 'automatic', lastAutoRate: 13000, lastAutoAt: new Date(Date.now() - 7 * 3600_000), refreshHours: 6 }), okFetch(13100, calls));
    await old.s.getSettings();
    expect(calls.length).toBe(0);
    expect(old.state.updates).toEqual([]);
  });

  test('[UT-FX-003] only an admin-entered rate is usable (usableRate -> null otherwise) @blocking @P0', async () => {
    note('D: toView + usableRate; A-08; FIN-0221 / D-061', 'an automatic rate, fresh or old, is refused for COD conversion (null); a manual rate is allowed and never stale');
    expect(FX_STALE_MS).toBe(24 * 3600_000);
    const stale = svc(baseRow({ mode: 'automatic', lastAutoRate: 13000, lastAutoAt: new Date(Date.now() - 30 * 3600_000), refreshHours: 1000, staleHours: 24 }));
    expect(await stale.s.usableRate()).toBeNull();
    const fresh = svc(baseRow({ mode: 'automatic', lastAutoRate: 13000, lastAutoAt: new Date(Date.now() - 2 * 3600_000), refreshHours: 1000, staleHours: 24 }));
    expect(await fresh.s.usableRate()).toBeNull();
    const manual = svc(baseRow({ mode: 'manual', manualRate: 13000 }));
    expect((await manual.s.usableRate())?.rate).toBe(13000);
    expect((await manual.s.getSettings()).stale).toBe(false);
  });

  test('[UT-FX-004] min-change helper unchanged; the service never replaces a rate by itself @blocking @P1', async () => {
    note('D #9: rateMovedEnough; FIN-0221 / D-061', 'helper keeps its threshold; no fetched rate replaces the stored one');
    expect(FX_MIN_CHANGE_PERCENT).toBe(0.5);
    expect(rateMovedEnough(10000, 10049, 0.5)).toBe(false);
    expect(rateMovedEnough(10000, 10050, 0.5)).toBe(true);
    expect(rateMovedEnough(10000, 9900, 0.5)).toBe(true);
    expect(rateMovedEnough(null, 1, 0.5)).toBe(true);
    const inside = svc(baseRow({ mode: 'automatic', lastAutoRate: 10000, lastAutoAt: new Date(0), refreshHours: 1, minChangePercent: 0.5 }), okFetch(10040));
    await inside.s.getSettings();
    expect(Number(inside.state.row.lastAutoRate)).toBe(10000);
    const above = svc(baseRow({ mode: 'automatic', lastAutoRate: 10000, lastAutoAt: new Date(0), refreshHours: 1, minChangePercent: 0.5 }), okFetch(10200));
    await above.s.getSettings();
    expect(Number(above.state.row.lastAutoRate)).toBe(10000);
  });

  test('[UT-FX-005] custom FX API: https only, private/loopback/metadata hosts refused (SSRF) @blocking @P0', async () => {
    note('D I-12 + SEC: SSRF', 'http:// refused; https to 127.0.0.1, localhost, 169.254.169.254, 10.x, ::1 must be refused WITHOUT any fetch call; public https accepted');
    const mk = () => { const calls: string[] = []; const f: typeof fetch = (async (u: any) => { calls.push(String(u)); return { ok: true, status: 200, json: async () => ({ usd: { syp: 13000 } }) } as any; }) as any; return { calls, f }; };
    const plain = mk();
    const r1 = await fetchUsdToSypFromCustomApi({ url: 'http://rates.example.com/x', jsonPath: 'usd.syp', rateUnit: 'old_syp' }, plain.f);
    expect(r1.ok).toBe(false);
    expect(plain.calls).toEqual([]);
    const pub = mk();
    const ok = await fetchUsdToSypFromCustomApi({ url: 'https://rates.example.com/x', jsonPath: 'usd.syp', rateUnit: 'old_syp' }, pub.f);
    expect(ok.ok).toBe(true);
    const leaked: string[] = [];
    for (const host of ['127.0.0.1', 'localhost', '169.254.169.254', '10.0.0.5', '192.168.1.1', '[::1]']) {
      const m = mk();
      const r = await fetchUsdToSypFromCustomApi({ url: `https://${host}/latest`, jsonPath: 'usd.syp', rateUnit: 'old_syp' }, m.f);
      if (r.ok || m.calls.length > 0) leaked.push(host);
    }
    expect(leaked, 'private hosts the server would call (SSRF)').toEqual([]);
  });

  test('[UT-FX-006] custom API response shapes: missing, string, negative, 0, huge @blocking @P1', async () => {
    note('C: fetchUsdToSypFromCustomApi', 'missing/negative/0/non-numeric rejected; numeric string accepted; huge finite accepted only if sane', ['huge-value cap is not in code (observation)']);
    const run = async (body: unknown, unit: 'old_syp' | 'new_syp' = 'old_syp') => fetchUsdToSypFromCustomApi(
      { url: 'https://rates.example.com/x', jsonPath: 'a.b', rateUnit: unit },
      (async () => ({ ok: true, status: 200, json: async () => body }) as any) as any);
    expect((await run({})).ok).toBe(false);
    expect((await run({ a: { b: -5 } })).ok).toBe(false);
    expect((await run({ a: { b: 0 } })).ok).toBe(false);
    expect((await run({ a: { b: 'abc' } })).ok).toBe(false);
    expect((await run({ a: { b: null } })).ok).toBe(false);
    const str = await run({ a: { b: '13000.5' } });
    expect(str.ok && str.rate).toBe(13000.5);
    expect(normalizeCustomRate(130, 'new_syp')).toBe(13000);
    const huge = await run({ a: { b: 1e15 } });
    test.info().annotations.push({ type: 'observation', description: `huge rate 1e15 accepted=${huge.ok} (no upper sanity bound in code)` });
  });

  test('[UT-FX-007] built-in source failure keeps the last rate and does not crash @blocking @P1', async () => {
    note('C: fetchUsdToSypRate + refreshAutomatic', 'both mirrors fail -> ok:false (never a placeholder 0); stored lastAutoRate unchanged, lastError set', ['"alert" = lastError surfaced in settings view']);
    const failing: typeof fetch = (async () => { throw new Error('ECONNRESET'); }) as any;
    const r = await fetchUsdToSypRate(failing);
    expect(r.ok).toBe(false);
    // FIN-0221 / D-061: the service no longer calls the source; the stored rate stays as history, unused.
    const { s, state } = svc(baseRow({ mode: 'automatic', lastAutoRate: 13000, lastAutoAt: new Date(0), refreshHours: 1 }), failing);
    const v = await s.getSettings();
    expect(Number(state.row.lastAutoRate)).toBe(13000);
    expect(state.updates).toEqual([]);
    expect(v.activeRate).toBeNull();
    expect(v.retiredAutomaticRate?.rate).toBe(13000);
  });
});

test.describe('UT shipping-fee (2.1)', () => {
  const rule = { baseRate: 2, baseWeightKg: 10, incrementKg: 5, incrementCharge: 1 };

  test('[UT-FEE-001] more specific location beats less specific (town > city > governorate) @blocking @P0', async () => {
    note('D page text + shipping-fee.service.resolveDestinationGroup', 'town group wins over city and governorate; falls back when town absent');
    const gov = 'دمشق', city = 'دمر', town = 'مشروع دمر';
    const keyT = locationKey({ level: 'town', governorate: gov, cityRegion: city, townNeighborhood: town });
    const keyC = locationKey({ level: 'city_region', governorate: gov, cityRegion: city });
    const keyG = locationKey({ level: 'governorate', governorate: gov });
    const g = (id: string, companyId: string | null) => ({ id, companyId, active: true });
    const rows = [
      { locationKey: keyG, level: 'governorate', companyId: null, group: g('gov', null) },
      { locationKey: keyC, level: 'city_region', companyId: null, group: g('city', null) },
      { locationKey: keyT, level: 'town', companyId: null, group: g('town', null) },
    ];
    const db: any = { shippingFeeGroupLocation: { findMany: async () => rows } };
    const s = new ShippingFeeService({} as any);
    expect((await s.resolveDestinationGroup(db, { governorate: gov, cityRegion: city, townNeighborhood: town }))?.group.id).toBe('town');
    expect((await s.resolveDestinationGroup(db, { governorate: gov, cityRegion: city }))?.group.id).toBe('city');
    expect((await s.resolveDestinationGroup(db, { governorate: gov }))?.group.id).toBe('gov');
  });

  test('[UT-FEE-002] weight policy "up to 10 kg + $1 per started 5 kg" exact table @blocking @P0', () => {
    note('D: shipping-fee.calculator ceil_partial', 'base 2.00; 10->2.00; 10.01->3.00; 14.99->3.00; 15->3.00 (exact boundary adds once); 15.01->4.00; 100->20.00; 0 kg rejected', ['A-09 base rate $2.00 chosen for the table']);
    const table: Array<[number, number]> = [[5, 2], [10, 2], [10.01, 3], [14.99, 3], [15, 3], [15.01, 4], [100, 20]];
    for (const [kg, amount] of table) expect(quoteClientShippingRate({ ...rule, weightKg: kg }).amount, `${kg} kg`).toBe(amount);
    expect(() => quoteClientShippingRate({ ...rule, weightKg: 0 })).toThrow(ShippingFeeValidationError);
    expect(countWeightIncrements(0.1 + 0.2 + 14.7, rule)).toBe(1); // float noise on a boundary does not add a step
    expect(() => quoteClientShippingRate({ ...rule, incrementKg: 0, weightKg: 12 })).toThrow(ShippingFeeValidationError);
  });

  test('[UT-FEE-003] destination with no covering group blocks confirm (NO_FEE_RATE) @blocking @P0', async () => {
    note('S #24: shipping-fee.service.syncClientRate(lock:true)', 'BadRequestException "No active shipping fee rate covers this destination"; error code NO_FEE_RATE per plan', ['plan names code NO_FEE_RATE; service throws plain BadRequestException']);
    const order = { id: 'o', companyId: 'c', city: 'دمشق', district: 'x', addressLine1: 'y', clientShippingRateAppliedAt: null, lines: [{ quantity: 1, product: { weightKg: 1 } }] };
    const db: any = {
      omsOrder: { findUnique: async () => order },
      shippingFeeGroup: { count: async () => 1 },
      shippingFeeSettings: { findUnique: async () => ({ baseWeightKg: 10, incrementKg: 5, incrementCharge: 1 }) },
      shippingFeeGroupLocation: { findMany: async () => [] },
    };
    const s = new ShippingFeeService({} as any);
    const unlocked = await s.syncClientRate(db, 'o', { lock: false });
    expect(unlocked).toMatchObject({ applied: false, reason: 'no_rate' });
    let err: any;
    try { await s.syncClientRate(db, 'o', { lock: true }); } catch (e) { err = e; }
    expect(err, 'confirm must be blocked').toBeTruthy();
    expect(String(err.message)).toMatch(/No active shipping fee rate/);
    expect.soft(JSON.stringify(err.getResponse?.() ?? err.message), 'machine-readable code per plan').toContain('NO_FEE_RATE');
  });

  test('[UT-FEE-004] inactive group ignored; group without destinations never matches @blocking @P1', async () => {
    note('I A-09: resolveDestinationGroup where group.active=true', 'the query filters on active groups and only locationKey matches count');
    let seenWhere: any;
    const db: any = { shippingFeeGroupLocation: { findMany: async ({ where }: any) => { seenWhere = where; return []; } } };
    const s = new ShippingFeeService({} as any);
    expect(await s.resolveDestinationGroup(db, { governorate: 'دمشق' })).toBeNull();
    expect(seenWhere.group).toEqual({ active: true });
    expect(seenWhere.locationKey.in).toEqual(['دمشق']);
    expect(await s.resolveDestinationGroup(db, {})).toBeNull();
  });

  test('[UT-FEE-005] per-client group overrides global at the same location @blocking @P1', async () => {
    note('D: resolveDestinationGroup', 'same key: client group wins; other client sees global');
    const key = locationKey({ level: 'city_region', governorate: 'دمشق', cityRegion: 'دمر' });
    const rows = [
      { locationKey: key, companyId: null, group: { id: 'global' } },
      { locationKey: key, companyId: 'c1', group: { id: 'client' } },
    ];
    const db: any = { shippingFeeGroupLocation: { findMany: async ({ where }: any) => rows.filter((r) => where.OR ? (r.companyId === null || where.OR.some((o: any) => o.companyId === r.companyId)) : r.companyId === null) } };
    const s = new ShippingFeeService({} as any);
    const input = { governorate: 'دمشق', cityRegion: 'دمر' };
    expect((await s.resolveDestinationGroup(db, { ...input, companyId: 'c1' }))?.group.id).toBe('client');
    expect((await s.resolveDestinationGroup(db, { ...input, companyId: 'c2' }))?.group.id).toBe('global');
    expect((await s.resolveDestinationGroup(db, input))?.group.id).toBe('global');
  });

  test('[UT-FEE-006] location catalogue covers all 14 governorates @nonblocking @P2', () => {
    note('D: system hierarchy', '14 governorates, each with at least one city/region', ['coverage-summary UI (covered/uncovered list) lives in ShippingFeeRatePage.tsx and is not importable as a pure function']);
    const h = getSyriaHierarchy();
    const govs = Object.keys(h);
    expect(govs.length).toBe(14);
    for (const g of govs) expect(Object.keys(h[g]).length, g).toBeGreaterThan(0);
    const svc = new ShippingFeeService({} as any);
    expect((svc.listLocations() as any).governorates.length).toBe(14);
  });
});
