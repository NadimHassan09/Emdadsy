import { useCallback } from 'react';

import { useFilters } from './useFilters';

/**
 * Filters that apply as the user types or selects (no Apply button), plus a page number.
 * They stay across list -> detail -> back until `reset` ("Reset filters").
 * `initial` must be a stable (module-level) object.
 */
export function useAppliedFilters<T extends { page: number }>(initial: T) {
  const { appliedFilters, applyPatch, resetFilters } = useFilters<T>(initial);

  /** Changes filter fields and goes back to page 1. */
  const setFilter = useCallback(
    (patch: Partial<Omit<T, 'page'>>) => applyPatch({ ...patch, page: 1 } as unknown as Partial<T>),
    [applyPatch],
  );

  const setPage = useCallback(
    (next: number | ((p: number) => number)) =>
      applyPatch({
        page: typeof next === 'function' ? next(appliedFilters.page) : next,
      } as unknown as Partial<T>),
    [applyPatch, appliedFilters.page],
  );

  return { filters: appliedFilters, setFilter, setPage, reset: resetFilters };
}
