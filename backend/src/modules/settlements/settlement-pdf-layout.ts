/**
 * P-007 (client 2026-12-22): how the orders of the client's settlement PDF are sorted and grouped. The admin picks it
 * on the print page, for one PDF or as the default of that client. It never changes an amount.
 */
import { IsIn, IsOptional } from 'class-validator';

import { REPORT_DIRECTIONS, type ReportDirection } from '../../pdf/report-order';

export const SETTLEMENT_PDF_SORTS = ['status', 'number', 'date', 'created', 'shipped', 'city', 'recipient', 'cod', 'net'] as const;
export const SETTLEMENT_PDF_GROUPS = ['none', 'status', 'city', 'day'] as const;

export type SettlementPdfLayout = {
  sort: (typeof SETTLEMENT_PDF_SORTS)[number];
  dir: ReportDirection;
  group: (typeof SETTLEMENT_PDF_GROUPS)[number];
};

/** The order the client approved: delivered first, returned last, in one list. */
export const STANDARD_PDF_LAYOUT: SettlementPdfLayout = { sort: 'status', dir: 'asc', group: 'none' };

export class SettlementPdfQueryDto implements Partial<SettlementPdfLayout> {
  @IsOptional()
  @IsIn(['ar', 'en'])
  lang?: 'ar' | 'en';

  @IsOptional()
  @IsIn(SETTLEMENT_PDF_SORTS)
  sort?: SettlementPdfLayout['sort'];

  @IsOptional()
  @IsIn(REPORT_DIRECTIONS)
  dir?: ReportDirection;

  @IsOptional()
  @IsIn(SETTLEMENT_PDF_GROUPS)
  group?: SettlementPdfLayout['group'];
}

export class SaveSettlementPdfLayoutDto implements SettlementPdfLayout {
  @IsIn(SETTLEMENT_PDF_SORTS)
  sort!: SettlementPdfLayout['sort'];

  @IsIn(REPORT_DIRECTIONS)
  dir!: ReportDirection;

  @IsIn(SETTLEMENT_PDF_GROUPS)
  group!: SettlementPdfLayout['group'];
}

/** Reads the client's saved default; a part that is missing or unknown takes the standard value. */
export function savedPdfLayout(value: unknown): SettlementPdfLayout {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const known = <T extends string>(list: readonly T[], x: unknown, standard: T) => (list.includes(x as T) ? (x as T) : standard);
  return {
    sort: known(SETTLEMENT_PDF_SORTS, v.sort, STANDARD_PDF_LAYOUT.sort),
    dir: known(REPORT_DIRECTIONS, v.dir, STANDARD_PDF_LAYOUT.dir),
    group: known(SETTLEMENT_PDF_GROUPS, v.group, STANDARD_PDF_LAYOUT.group),
  };
}

/** What is chosen for this one PDF wins over the client's saved default. */
export function chosenPdfLayout(chosen: Partial<SettlementPdfLayout>, saved: unknown): SettlementPdfLayout {
  const base = savedPdfLayout(saved);
  return { sort: chosen.sort ?? base.sort, dir: chosen.dir ?? base.dir, group: chosen.group ?? base.group };
}
