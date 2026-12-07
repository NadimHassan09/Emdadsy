import type { AssistantDraftReport } from '../api/assistant';

export interface DraftSummary {
  title: string;
  tables: Array<{ title: string; columns: string[] }>;
  chartCount: number;
}

function asStrings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** Short, display-only summary of a report design: title, tables, columns, charts. */
export function summarizeDraft(draft: AssistantDraftReport): DraftSummary {
  const tables = (draft.sections ?? []).map((s) => {
    const spec = (s.querySpec && typeof s.querySpec === 'object' ? s.querySpec : {}) as Record<string, unknown>;
    const aggs = Array.isArray(spec.aggregations)
      ? (spec.aggregations as Array<Record<string, unknown>>)
          .map((a) => (typeof a?.alias === 'string' ? a.alias : typeof a?.field === 'string' ? a.field : ''))
          .filter(Boolean)
      : [];
    const columns = Array.from(new Set([...asStrings(spec.groupBy), ...asStrings(spec.fields), ...aggs]));
    return { title: s.title, columns };
  });
  const chartCount = (draft.sections ?? []).reduce((n, s) => n + (s.charts?.length ?? 0), 0);
  return { title: draft.title, tables, chartCount };
}
