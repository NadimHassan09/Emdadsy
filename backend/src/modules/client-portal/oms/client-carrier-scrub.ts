import {
  BABEL_EXPRESS_CODE,
  DELIVERY_JOUD_CODE,
  FATIH_CARGO_CODE,
  MOCK_CARRIER_CODE,
  SENA_EXPRESS_CODE,
  SILA_SY_CODE,
} from '../../shipping/shipping.constants';

/**
 * M2-02a: remove carrier company names from text a client will read (owner: carrier names and
 * integration details stay internal). Covers provider codes, the seeded display names and the
 * names admins typed on outbound orders, in Arabic and English.
 *
 * Words are matched on their edges with letters/digits lookarounds, not `\b`: JavaScript's `\b`
 * does not see Arabic letters, and a plain substring match would damage words such as
 * "موجود" (contains "جود") or "صلاة".
 */
const CARRIER_PHRASES: string[] = [
  // Provider codes (also written with spaces or dashes).
  ...[BABEL_EXPRESS_CODE, SILA_SY_CODE, SENA_EXPRESS_CODE, DELIVERY_JOUD_CODE, FATIH_CARGO_CODE, MOCK_CARRIER_CODE],
  // English names.
  'babel express',
  'babel',
  'sila-sy.com',
  'sila-sy',
  'sila sy',
  'sila.com',
  'sila',
  'sena express',
  'sena',
  'deliveroo joud',
  'delivery joud',
  'deliveroo',
  'olivery',
  'joud',
  'fatih cargo',
  'fatih',
  'tarabut',
  'masarat',
  'logestechs',
  // Arabic names.
  'شركة سينا',
  'سينا',
  'بابل اكسبرس',
  'بابل إكسبرس',
  'بابل',
  'بابيل',
  'صلة',
  'ديليفرو جود',
  'ديليفرو',
  'جود',
  'الفاتح للشحن',
  'الفاتح',
  'ترابط',
  'مسارات',
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A code like BABEL_EXPRESS also matches "babel express" and "babel-express". */
function phrasePattern(p: string): string {
  return p
    .split(/[\s_-]+/)
    .map(escape)
    .join('[\\s_-]*');
}

const ALTERNATION = [...new Set(CARRIER_PHRASES.map((p) => p.toLowerCase()))]
  .sort((a, b) => b.length - a.length) // longest first: "babel express" before "babel"
  .map(phrasePattern)
  .join('|');

// Not preceded or followed by a letter or digit (any script). Brackets around a name go too.
const CARRIER_RE = new RegExp(`[(\\[]?(?<![\\p{L}\\p{N}])(?:${ALTERNATION})(?![\\p{L}\\p{N}])[)\\]]?`, 'giu');

// A removed name is first marked, so a linking word left in front of it at the end of the text
// ("Delivered by …", "تم التسليم عبر …") can go with it. The same words elsewhere stay.
const MARK = '\u0001';
const HANGING_RE = new RegExp(
  `(?:\\s+(?:by|via|through|with|عبر|بواسطة|من خلال|مع|لدى))?\\s*${MARK}(?=[\\s${MARK}.,،:;!?]*$)`,
  'giu',
);

export function scrubCarrierNames(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .replace(CARRIER_RE, MARK)
    .replace(HANGING_RE, '')
    .replace(new RegExp(MARK, 'g'), ' ')
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/\s+([،,.:;!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/^[\s،,.:;\-–—]+|[\s،,:;\-–—]+$/g, '')
    .trim();
  return cleaned || null;
}
