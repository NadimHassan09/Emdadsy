import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Owner 2026-12-08: a dashboard card opens a list already filtered. When the URL names any filter of
 * the page, those values replace the remembered filters (the others go back to their defaults).
 * Each URL is applied once, so changing a filter on the page afterwards is not undone.
 */
export function useUrlFilters<T extends object>(defaults: T, apply: (patch: T) => void): void {
  const [searchParams] = useSearchParams();
  const applied = useRef<string | null>(null);
  const search = searchParams.toString();

  useEffect(() => {
    if (applied.current === search) return;
    applied.current = search;
    const params = new URLSearchParams(search);
    const keys = Object.keys(defaults).filter((key) => params.has(key));
    if (keys.length === 0) return;
    apply({ ...defaults, ...Object.fromEntries(keys.map((key) => [key, params.get(key) ?? ''])) });
  }, [search, defaults, apply]);
}
