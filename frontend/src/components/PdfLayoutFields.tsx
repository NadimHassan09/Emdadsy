import { useId } from 'react';

import { Field, Select } from '@ds5';

import { DIRECTION_LABEL, type GroupOption, type PdfDirection, type PdfLayout, type SortOption } from '../lib/pdf-layout';

/** P-007: the three choices for a PDF report: sort by, which way, and group by. */
export function PdfLayoutFields<S extends string, G extends string>({
  value,
  onChange,
  sorts,
  groups,
  isArabic,
}: {
  value: PdfLayout<S, G>;
  onChange: (next: PdfLayout<S, G>) => void;
  sorts: SortOption<S>[];
  groups: GroupOption<G>[];
  isArabic: boolean;
}) {
  const id = useId();
  const t = (x: { en: string; ar: string }) => (isArabic ? x.ar : x.en);
  const kind = sorts.find((s) => s.value === value.sort)?.kind ?? 'text';
  return (
    <>
      <Field label={t({ en: 'Sort by', ar: 'ترتيب حسب' })} htmlFor={`${id}-sort`}>
        <Select id={`${id}-sort`} data-testid="pdf-sort" value={value.sort} onChange={(e) => onChange({ ...value, sort: e.target.value as S })}>
          {sorts.map((s) => (
            <option key={s.value} value={s.value}>
              {t(s)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t({ en: 'Order', ar: 'الاتجاه' })} htmlFor={`${id}-dir`}>
        <Select id={`${id}-dir`} data-testid="pdf-dir" value={value.dir} onChange={(e) => onChange({ ...value, dir: e.target.value as PdfDirection })}>
          {(['asc', 'desc'] as const).map((d) => (
            <option key={d} value={d}>
              {t(DIRECTION_LABEL[kind][d])}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t({ en: 'Group by', ar: 'تجميع حسب' })} htmlFor={`${id}-group`}>
        <Select id={`${id}-group`} data-testid="pdf-group" value={value.group} onChange={(e) => onChange({ ...value, group: e.target.value as G })}>
          {groups.map((g) => (
            <option key={g.value} value={g.value}>
              {t(g)}
            </option>
          ))}
        </Select>
      </Field>
    </>
  );
}
