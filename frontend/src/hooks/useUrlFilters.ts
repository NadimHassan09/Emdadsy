import { useFiltersFromAddress } from './useFiltersFromAddress';

/**
 * Owner 2026-12-08: a dashboard card opens a list already filtered. When the URL names any filter of
 * the page, those values replace the remembered filters (the others go back to their defaults).
 * Coming back to the list keeps the filters chosen on the page (P-005, `useFiltersFromAddress`).
 */
export function useUrlFilters<T extends object>(defaults: T, apply: (patch: T) => void): void {
  useFiltersFromAddress((params) => {
    const keys = Object.keys(defaults).filter((key) => params.has(key));
    if (keys.length === 0) return;
    apply({ ...defaults, ...Object.fromEntries(keys.map((key) => [key, params.get(key) ?? ''])) });
  });
}
