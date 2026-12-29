import type { ReportingQueryResult } from './reporting-query/reporting-query.service';

/**
 * The written part of a report comes from an AI model, which sometimes misquotes a total. A figure of 1,000 or more has
 * to stand in the data of the report; a sentence with any other is left out (D-184). The tables never pass through here.
 */
const CHECK_FROM = 1000;
/** A number on its own: not part of a code, a date or a longer number. */
const FIGURE = /(?<![\p{L}\d.,/-])\d+(?:,\d+)*(?:\.\d+)?(?![\p{L}\d/-])/gu;

const latin = (text: string): string =>
  text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/٬/g, ',').replace(/٫/g, '.');

type Figures = Pick<ReportingQueryResult, 'totalMatched' | 'summaryStats' | 'rows'>;

export function knownFigures(datasets: Figures[]): ReadonlySet<number> {
  const values = datasets.flatMap((d) => [d.totalMatched, ...d.summaryStats.map((s) => s.value), ...d.rows.flatMap((r) => Object.values(r))]);
  return new Set(values.filter((v) => v !== null && v !== '' && typeof v !== 'boolean').map((v) => Math.round(Number(v))).filter(Number.isFinite));
}

export function withoutUnknownFigures(text: string, known: ReadonlySet<number>): string {
  const isUnknown = (sentence: string) =>
    [...latin(sentence).matchAll(FIGURE)].some(([figure]) => {
      const n = Number(figure.replace(/,/g, ''));
      const isYear = /^(19|20)\d\d$/.test(figure);
      return n >= CHECK_FROM && !isYear && !known.has(Math.round(n)) && !known.has(Math.floor(n));
    });
  const sentences = text.split(/(?<=[.!?؟])\s+/);
  return sentences.some(isUnknown) ? sentences.filter((s) => !isUnknown(s)).join(' ') : text;
}
