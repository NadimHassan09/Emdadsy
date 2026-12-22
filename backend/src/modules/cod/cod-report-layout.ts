import type { ReportDirection } from '../../pdf/report-order';

/** P-007 (client 2026-12-22): the choices for the COD PDF, picked at each export. */
export const COD_REPORT_SORTS = ['created', 'number', 'collected', 'paid', 'client', 'city', 'recipient', 'amount'] as const;
export const COD_REPORT_GROUPS = ['none', 'client', 'status', 'city'] as const;

export type CodReportLayout = {
  sort: (typeof COD_REPORT_SORTS)[number];
  dir: ReportDirection;
  group: (typeof COD_REPORT_GROUPS)[number];
};
