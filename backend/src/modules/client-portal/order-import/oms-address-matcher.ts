import { foldArabicLetters } from '../../../common/utils/arabic-text-normalize';
import { LOCATION_ALIASES } from '../external-api/syria-address';
import hierarchyJson from '../external-api/syria-address-hierarchy.json';

/**
 * M2-04 — matching address names that got around the template drop-downs (pasted or typed).
 *
 * Per level, under its parent only (a city inside its governorate, a neighborhood inside its city):
 * 1. exact                         → accepted
 * 2. same after spelling folds      → "corrected" (أ/إ/آ, ة/ه, ى/ي, diacritics, spaces)
 * 3. a known other name (Aleppo)    → "corrected"
 * 4. same name without "حي"/"ال"/the " - city" tail → "corrected" when only one fits
 * 5. close spellings               → "suggested" (one clear one-letter typo) or up to 3 "choose"
 * 6. nothing close                 → error on that column
 * A suggestion or a choice is never applied without the trader. Names of 4 letters or fewer are
 * never guessed: past the spelling folds they only get choices.
 */
const HIERARCHY = hierarchyJson as Record<string, Record<string, string[]>>;
const GOVERNORATES = Object.keys(HIERARCHY);

export type ImportAddressField = 'governorate' | 'city' | 'neighborhood';
export const IMPORT_ADDRESS_FIELDS: readonly ImportAddressField[] = ['governorate', 'city', 'neighborhood'];

export type AddressCellMatch =
  | { status: 'exact' | 'corrected' | 'chosen'; input: string; value: string }
  | { status: 'suggested' | 'choose'; input: string; options: string[] }
  | { status: 'error'; input: string; message: string }
  /** The parent is not settled yet, so this name cannot be checked. */
  | { status: 'waiting'; input: string };

export type AddressMatch = Record<ImportAddressField, AddressCellMatch> & {
  resolved: { governorate: string; city: string; neighborhood: string } | null;
};

export type AddressChoices = Partial<Record<ImportAddressField, string>>;

const MAX_OPTIONS = 3;

// ---------- comparable forms ----------

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

function base(value: string): string {
  return foldArabicLetters(
    String(value ?? '')
      .normalize('NFKC')
      .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
      .toLowerCase(),
  )
    .replace(/[()[\]{}"'`.,،؛;:_/\\|+*#!?؟\t]/g, ' ')
    .replace(/\s*-\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim();
}

const GENERIC_FIRST_WORDS = new Set(['مركز', 'مدينه', 'محافظه', 'منطقه', 'ناحيه', 'حي', 'بلده', 'قريه', 'محله']);
const stripAl = (w: string) => (w.length > 4 && w.startsWith('ال') ? w.slice(2) : w);

const formsCache = new Map<string, string[]>();
/** Full name, the part before " - ", without a leading generic word, without "ال", without spaces. */
function forms(name: string): string[] {
  const cached = formsCache.get(name);
  if (cached) return cached;
  const b = base(name);
  const out = new Set<string>([b]);
  const head = b.split(' - ')[0]!.trim();
  out.add(head);
  for (const v of [b, head]) {
    const words = v.replace(/ - /g, ' ').split(' ').filter(Boolean);
    const kept = words.filter((w, i) => !(i === 0 && words.length > 1 && GENERIC_FIRST_WORDS.has(w)));
    out.add(kept.join(' '));
    out.add(kept.map(stripAl).join(' '));
  }
  for (const f of [...out]) out.add(f.replace(/ /g, ''));
  out.delete('');
  const result = [...out];
  formsCache.set(name, result);
  return result;
}

const letters = (fs: string[]) => Math.min(...fs.map((f) => f.replace(/ /g, '').length));

// ---------- Arabic-aware edit distance (look-alike letters cost half) ----------

const LOOK_ALIKE: Record<string, number[]> = {};
[['ث', 'س', 'ص'], ['ت', 'ط'], ['د', 'ض', 'ذ', 'ظ'], ['ذ', 'ز'], ['ح', 'ه'], ['ق', 'ك'], ['ع', 'ا']].forEach((group, i) =>
  group.forEach((ch) => (LOOK_ALIKE[ch] = (LOOK_ALIKE[ch] ?? []).concat(i))),
);
const lookAlike = (a: string, b: string) => (LOOK_ALIKE[a] ?? []).some((g) => (LOOK_ALIKE[b] ?? []).includes(g));

function distance(a: string, b: string): number {
  const n = a.length;
  const m = b.length;
  if (Math.abs(n - m) > 3) return 99;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => [i, ...new Array<number>(m).fill(0)]);
  for (let j = 0; j <= m; j++) d[0]![j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sub = a[i - 1] === b[j - 1] ? 0 : lookAlike(a[i - 1]!, b[j - 1]!) ? 0.5 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + sub);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
      }
    }
  }
  return d[n]![m]!;
}

/** How far a spelling may be from a name to be offered at all, by the length of what was typed. */
const closeEnough = (d: number, len: number) => (len <= 3 ? d === 0 : len <= 5 ? d <= 1 : len <= 9 ? d <= 2 : d <= 2.5);

// ---------- other names people really use ----------

const GOVERNORATE_ALIASES: Record<string, string[]> = {
  حلب: ['aleppo', 'halab', 'haleb'],
  دمشق: ['damascus', 'dimashq', 'demashq', 'الشام', 'شام', 'sham', 'al sham'],
  'ريف دمشق': ['rif dimashq', 'reef dimashq', 'rif damascus', 'rural damascus', 'damascus countryside', 'ريف الشام'],
  حمص: ['homs', 'hims'],
  حماة: ['hama', 'hamah'],
  إدلب: ['idlib', 'idleb', 'edlib', 'edleb'],
  اللاذقية: ['latakia', 'lattakia', 'latakiya'],
  طرطوس: ['tartus', 'tartous'],
  درعا: ['daraa', 'deraa'],
  السويداء: ['suwayda', 'sweida', 'swaida', 'as suwayda'],
  القنيطرة: ['quneitra', 'kuneitra'],
  الحسكة: ['hasakah', 'hasaka', 'hassakeh', 'hasakeh', 'al hasakah'],
  'دير الزور': ['deir ez zor', 'deir ezzor', 'deir al zor', 'deir el zor', 'deirezzor'],
  الرقة: ['raqqa', 'raqqah', 'ar raqqa'],
};

const aliasKey = (s: string) => base(s).replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
const ALIASES = new Map<string, string>();
for (const [from, to] of Object.entries(LOCATION_ALIASES)) ALIASES.set(aliasKey(from), to);
for (const [gov, names] of Object.entries(GOVERNORATE_ALIASES)) for (const n of names) ALIASES.set(aliasKey(n), gov);

// ---------- one level ----------

type LevelResult =
  | { status: 'exact' | 'corrected'; value: string }
  | { status: 'suggested' | 'choose'; options: string[] }
  | { status: 'none' };

const levelCache = new Map<string, LevelResult>();

function matchLevel(raw: string, candidates: string[], cacheKey: string): LevelResult {
  const key = `${cacheKey}\u0000${raw}`;
  const cached = levelCache.get(key);
  if (cached) return cached;
  const result = matchLevelUncached(raw, candidates);
  if (levelCache.size > 5000) levelCache.clear();
  levelCache.set(key, result);
  return result;
}

function matchLevelUncached(raw: string, candidates: string[]): LevelResult {
  if (candidates.includes(raw)) return { status: 'exact', value: raw };

  // Same name after spelling folds.
  const b = base(raw);
  const sameSpelling = candidates.filter((c) => base(c) === b);
  if (sameSpelling.length === 1) return { status: 'corrected', value: sameSpelling[0]! };
  if (sameSpelling.length > 1) return { status: 'choose', options: sameSpelling.slice(0, MAX_OPTIONS) };

  // A known other name (English spelling, colloquial name).
  const aliased = ALIASES.get(aliasKey(raw));
  if (aliased) {
    const hits = candidates.filter((c) => base(c) === base(aliased));
    if (hits.length === 1) return { status: 'corrected', value: hits[0]! };
  }

  const typed = forms(raw);
  const typedLetters = letters(typed);
  const short = typedLetters <= 4;

  // Same name without "حي" / "ال" / the " - city" tail.
  const sameName = candidates.filter((c) => forms(c).some((f) => typed.includes(f)));
  if (sameName.length === 1 && !short) return { status: 'corrected', value: sameName[0]! };
  if (sameName.length >= 1) return { status: 'choose', options: sameName.slice(0, MAX_OPTIONS) };

  // Close spellings.
  const scored = candidates
    .map((c) => {
      const cf = forms(c);
      let d = 99;
      for (const f of cf) for (const t of typed) d = Math.min(d, distance(t, f));
      return { c, d, len: letters(cf) };
    })
    .filter((s) => closeEnough(s.d, typedLetters))
    .sort((x, y) => x.d - y.d || x.c.localeCompare(y.c, 'ar'));
  if (scored.length === 1 && scored[0]!.d <= 1 && !short && scored[0]!.len > 4) {
    return { status: 'suggested', options: [scored[0]!.c] };
  }
  if (scored.length) return { status: 'choose', options: scored.slice(0, MAX_OPTIONS).map((s) => s.c) };

  // A longer name that starts with what was typed ("المزة" → "المزة القديمة").
  const starts = candidates.filter((c) =>
    forms(c).some((f) => typed.some((t) => t.length >= 3 && f.startsWith(`${t} `))),
  );
  if (starts.length) return { status: 'choose', options: starts.slice(0, MAX_OPTIONS) };

  return { status: 'none' };
}

const REQUIRED: Record<ImportAddressField, string> = {
  governorate: 'Governorate is required.',
  city: 'City is required.',
  neighborhood: 'Neighborhood is required.',
};

function cell(
  field: ImportAddressField,
  rawInput: string | undefined,
  candidates: string[],
  cacheKey: string,
  chosen: string | undefined,
  unknown: (raw: string) => string,
): AddressCellMatch {
  const input = String(rawInput ?? '').trim();
  if (!input) return { status: 'error', input, message: REQUIRED[field] };
  const r = matchLevel(input, candidates, cacheKey);
  if (r.status === 'exact' || r.status === 'corrected') return { status: r.status, input, value: r.value };
  if (r.status === 'suggested' || r.status === 'choose') {
    // The trader's pick counts only when it is one of the names offered for this cell.
    if (chosen && r.options.includes(chosen)) return { status: 'chosen', input, value: chosen };
    return { status: r.status, input, options: r.options };
  }
  return { status: 'error', input, message: unknown(input) };
}

const settled = (c: AddressCellMatch): c is Extract<AddressCellMatch, { value: string }> =>
  c.status === 'exact' || c.status === 'corrected' || c.status === 'chosen';

function waitingOrRequired(field: ImportAddressField, rawInput: string | undefined): AddressCellMatch {
  const input = String(rawInput ?? '').trim();
  return input ? { status: 'waiting', input } : { status: 'error', input, message: REQUIRED[field] };
}

export function matchImportAddress(
  input: { governorate?: string; city?: string; neighborhood?: string },
  chosen: AddressChoices = {},
): AddressMatch {
  const governorate = cell('governorate', input.governorate, GOVERNORATES, 'gov', chosen.governorate, (raw) =>
    `Unknown governorate "${raw}". Pick it from the template list.`,
  );
  if (!settled(governorate)) {
    return {
      governorate,
      city: waitingOrRequired('city', input.city),
      neighborhood: waitingOrRequired('neighborhood', input.neighborhood),
      resolved: null,
    };
  }

  const gov = governorate.value;
  const city = cell('city', input.city, Object.keys(HIERARCHY[gov] ?? {}), `city|${gov}`, chosen.city, (raw) =>
    `"${raw}" is not a city of ${gov}. Pick it from the template list.`,
  );
  if (!settled(city)) {
    return { governorate, city, neighborhood: waitingOrRequired('neighborhood', input.neighborhood), resolved: null };
  }

  const cityName = city.value;
  const neighborhood = cell(
    'neighborhood',
    input.neighborhood,
    HIERARCHY[gov]?.[cityName] ?? [],
    `hood|${gov}|${cityName}`,
    chosen.neighborhood,
    (raw) => `"${raw}" is not a neighborhood of ${cityName} (${gov}). Pick it from the template list.`,
  );
  return {
    governorate,
    city,
    neighborhood,
    resolved: settled(neighborhood) ? { governorate: gov, city: cityName, neighborhood: neighborhood.value } : null,
  };
}
