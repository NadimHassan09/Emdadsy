import hierarchyJson from '../external-api/syria-address-hierarchy.json';
import { matchImportAddress } from './oms-address-matcher';

/**
 * M2-04 part 2 — address names that get around the template drop-downs (pasted or typed).
 * Cases approved with the user on 2026-12-01 (A1–A6):
 * a safe spelling fix is shown as "corrected"; a guess is never applied without the trader;
 * short names are never guessed; a name is only searched under its own parent.
 */
const H = hierarchyJson as Record<string, Record<string, string[]>>;

const address = (governorate: string, city = 'دمشق', neighborhood = 'حي الروضة - دمشق') => ({
  governorate,
  city,
  neighborhood,
});

describe('M2-04 address matcher', () => {
  it('a name taken from the drop-down is exact', () => {
    const r = matchImportAddress(address('دمشق'));
    expect(r.governorate).toMatchObject({ status: 'exact', value: 'دمشق' });
    expect(r.city).toMatchObject({ status: 'exact', value: 'دمشق' });
    expect(r.neighborhood).toMatchObject({ status: 'exact', value: 'حي الروضة - دمشق' });
    expect(r.resolved).toEqual({ governorate: 'دمشق', city: 'دمشق', neighborhood: 'حي الروضة - دمشق' });
  });

  describe('A1: the same name spelled differently is accepted and shown as corrected', () => {
    it.each([
      ['ة written as ه', 'حماه', 'حماة'],
      ['hamza left out', 'ادلب', 'إدلب'],
      ['diacritics', 'دِمَشق', 'دمشق'],
      ['extra spaces', '  دير   الزور ', 'دير الزور'],
    ])('%s: "%s" → %s', (_label, typed, canonical) => {
      const r = matchImportAddress({ governorate: typed, city: '', neighborhood: '' });
      expect(r.governorate).toMatchObject({ status: 'corrected', input: typed.trim(), value: canonical });
    });

    it('ى written instead of ي in a neighborhood', () => {
      const r = matchImportAddress(address('دمشق', 'دمشق', 'المالكى'));
      expect(r.neighborhood).toMatchObject({ status: 'corrected', value: 'المالكي' });
      expect(r.resolved?.neighborhood).toBe('المالكي');
    });

    it('ة written as ه when the city also has a longer name with the same word', () => {
      // Damascus has both "الروضة" and "حي الروضة - دمشق": the plain spelling fix wins.
      const r = matchImportAddress(address('دمشق', 'دمشق', 'الروضه'));
      expect(r.neighborhood).toMatchObject({ status: 'corrected', value: 'الروضة' });
    });

    it('known other names of a governorate (Aleppo, الشام) are corrected', () => {
      expect(matchImportAddress({ governorate: 'Aleppo', city: '', neighborhood: '' }).governorate).toMatchObject({
        status: 'corrected',
        value: 'حلب',
      });
      expect(matchImportAddress({ governorate: 'الشام', city: '', neighborhood: '' }).governorate).toMatchObject({
        status: 'corrected',
        value: 'دمشق',
      });
    });
  });

  describe('A2: a one-letter typo in a name longer than 4 letters with one close match is suggested', () => {
    it.each([
      ['a letter missing', 'السويدا', 'السويداء'],
      ['a wrong letter', 'اللاذقبة', 'اللاذقية'],
      ['a look-alike letter', 'طرطوص', 'طرطوس'],
    ])('%s: "%s" → suggest %s, not applied', (_label, typed, canonical) => {
      const r = matchImportAddress({ governorate: typed, city: '', neighborhood: '' });
      expect(r.governorate).toMatchObject({ status: 'suggested', input: typed, options: [canonical] });
      expect(r.resolved).toBeNull();
    });

    it('the trader confirms the suggestion', () => {
      const r = matchImportAddress(
        { governorate: 'السويدا', city: 'القريا', neighborhood: '' },
        { governorate: 'السويداء' },
      );
      expect(r.governorate).toMatchObject({ status: 'chosen', value: 'السويداء' });
      expect(r.city).toMatchObject({ status: 'exact', value: 'القريا' });
    });

    it('a pick that is not one of the offered names is ignored', () => {
      const r = matchImportAddress({ governorate: 'السويدا', city: '', neighborhood: '' }, { governorate: 'حلب' });
      expect(r.governorate).toMatchObject({ status: 'suggested', options: ['السويداء'] });
    });
  });

  describe('A3: several close matches give up to 3 choices', () => {
    it('a city with two close names', () => {
      const r = matchImportAddress({ governorate: 'حلب', city: 'الحاضب', neighborhood: '' });
      expect(r.city.status).toBe('choose');
      expect(r.city).toMatchObject({ options: expect.arrayContaining(['الحاجب', 'الحاضر']) });
      expect((r.city as { options: string[] }).options.length).toBeLessThanOrEqual(3);
      expect(r.resolved).toBeNull();
    });

    it('a neighborhood that fits two names of the city', () => {
      const r = matchImportAddress(address('دمشق', 'دمشق', 'روضه'));
      expect(r.neighborhood).toMatchObject({
        status: 'choose',
        options: expect.arrayContaining(['الروضة', 'حي الروضة - دمشق']),
      });
    });

    it('the trader picks one of the choices', () => {
      const r = matchImportAddress({ governorate: 'حلب', city: 'الحاضب', neighborhood: 'العيس' }, { city: 'الحاضر' });
      expect(r.city).toMatchObject({ status: 'chosen', value: 'الحاضر' });
      expect(r.neighborhood).toMatchObject({ status: 'exact', value: 'العيس' });
      expect(r.resolved).toEqual({ governorate: 'حلب', city: 'الحاضر', neighborhood: 'العيس' });
    });
  });

  describe('A4: names of 4 letters or fewer are never guessed', () => {
    it('3 letters with a look-alike letter: an error, no guess', () => {
      const r = matchImportAddress({ governorate: 'حمس', city: '', neighborhood: '' });
      expect(r.governorate.status).toBe('error');
    });

    it.each([
      ['a 4-letter governorate', { governorate: 'درعه', city: '', neighborhood: '' }, 'governorate', 'درعا'],
      ['a 4-letter city', { governorate: 'حلب', city: 'بلبك', neighborhood: '' }, 'city', 'بلبل'],
      ['a 5-letter typo of a 4-letter city', { governorate: 'حمص', city: 'تلدوو', neighborhood: '' }, 'city', 'تلدو'],
    ])('%s is offered as a choice, never suggested or corrected', (_label, input, field, option) => {
      const r = matchImportAddress(input);
      const cell = r[field as 'governorate' | 'city'];
      expect(cell).toMatchObject({ status: 'choose', options: expect.arrayContaining([option]) });
    });

    it('an exact short name is still exact', () => {
      const r = matchImportAddress({ governorate: 'حلب', city: 'بلبل', neighborhood: '' });
      expect(r.city).toMatchObject({ status: 'exact', value: 'بلبل' });
    });
  });

  describe('A5: nothing close is an error on that column', () => {
    it('unknown governorate', () => {
      const r = matchImportAddress({ governorate: 'باريس', city: 'دمشق', neighborhood: 'الروضة' });
      expect(r.governorate).toMatchObject({ status: 'error' });
      expect((r.governorate as { message: string }).message).toContain('باريس');
      expect(r.resolved).toBeNull();
    });

    it('an empty cell is reported as required', () => {
      const r = matchImportAddress({ governorate: 'دمشق', city: 'دمشق', neighborhood: '' });
      expect(r.neighborhood).toMatchObject({ status: 'error', message: 'Neighborhood is required.' });
    });

    it('the city and neighborhood wait while the governorate is not settled', () => {
      const r = matchImportAddress({ governorate: 'باريس', city: 'دمشق', neighborhood: 'الروضة' });
      expect(r.city.status).toBe('waiting');
      expect(r.neighborhood.status).toBe('waiting');
    });
  });

  describe('A6: a city is searched only inside its governorate, a neighborhood only inside its city', () => {
    it('a city of another governorate is not taken from there', () => {
      // القامشلي is a city of الحسكة, not of حلب.
      const r = matchImportAddress({ governorate: 'حلب', city: 'القامشلي', neighborhood: '' });
      expect(r.city.status).toBe('error');
    });

    it('a neighborhood of another city is never offered; only names of the stated city are', () => {
      // الشهباء is in Aleppo. Under Damascus only Damascus names may come back.
      const r = matchImportAddress(address('دمشق', 'دمشق', 'الشهباء'));
      expect(r.neighborhood.status).not.toBe('corrected');
      const options = (r.neighborhood as { options?: string[] }).options ?? [];
      expect(options).not.toContain('الشهباء');
      for (const o of options) expect(H['دمشق']!['دمشق']).toContain(o);
    });
  });
});
