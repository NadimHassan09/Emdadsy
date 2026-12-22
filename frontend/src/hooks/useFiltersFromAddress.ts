import { useCallback, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

import { clearListUiCache, readListUiCache, writeListUiCache } from '../../../shared/design-system-next/hooks/listUiCache';

const cacheKey = (pathname: string) => `filtersAddress:${pathname}`;

/** Lists whose last address was saved by this page load. After a full load only a reload may trust the saved one. */
const visitedHere = new Set<string>();

function pageWasReloaded(): boolean {
  const nav = performance.getEntriesByType?.('navigation')?.[0] as PerformanceNavigationTiming | undefined;
  return nav?.type === 'reload' || nav?.type === 'back_forward';
}

/** Tests only: start as a new page load (`keepSaved` leaves what the browser tab remembers). */
export function forgetVisitedAddresses({ keepSaved = false } = {}): void {
  if (!keepSaved) visitedHere.forEach((pathname) => clearListUiCache(cacheKey(pathname)));
  visitedHere.clear();
}

/**
 * Filters in the address of a list (`?status=…` from a dashboard card or a copied link).
 *
 * P-005 (D-157): a new link opens the list with exactly its filters. Coming back to the list (browser Back from an
 * order, or a reload) is the same history entry, so the address is not read again: it knows only some filters and
 * would throw away the ones chosen on the page. `apply` gets the parameters of a new address only.
 *
 * Returns `markOwn`: call it with the query string before the page itself writes its filters to the address.
 */
export function useFiltersFromAddress(apply: (params: URLSearchParams) => void): (search: string) => void {
  const { pathname, search, key } = useLocation();
  const lastSearch = useRef<string | null>(null);
  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    const params = new URLSearchParams(search);
    const query = params.toString();
    const visit = `${key}|${query}`;
    const cameBack =
      lastSearch.current === null &&
      (visitedHere.has(pathname) || pageWasReloaded()) &&
      readListUiCache<string>(cacheKey(pathname)) === visit;
    const alreadyApplied = lastSearch.current === query;
    lastSearch.current = query;
    visitedHere.add(pathname);
    writeListUiCache(cacheKey(pathname), visit);
    if (cameBack || alreadyApplied || !query) return;
    applyRef.current(params);
  }, [pathname, search, key]);

  return useCallback((own: string) => {
    lastSearch.current = new URLSearchParams(own).toString();
  }, []);
}
