export const PERIODS = ['today', '7d', 'month', '30d', 'all', 'custom'] as const;
export type DashboardPeriod = (typeof PERIODS)[number];

const day = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Calendar days (YYYY-MM-DD) of a dashboard period; '' means open-ended. */
export function periodRange(period: DashboardPeriod, now: Date, from = '', to = ''): { from: string; to: string } {
  if (period === 'all') return { from: '', to: '' };
  if (period === 'custom') return { from, to };
  const back = (days: number) => day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
  const start = {
    today: back(0),
    '7d': back(6),
    '30d': back(29),
    month: day(new Date(now.getFullYear(), now.getMonth(), 1)),
  }[period];
  return { from: start, to: back(0) };
}

/**
 * A list page link with its filters. Empty values stay in the URL: they clear the filter the list
 * remembers from an earlier visit.
 */
export function listLink(path: string, filters?: Record<string, string>): string {
  return filters ? `${path}?${new URLSearchParams(filters).toString()}` : path;
}
