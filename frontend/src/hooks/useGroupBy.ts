import { useCallback, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

import { useCachedState } from '../../../shared/design-system-next/hooks/useCachedState';
import { clearListUiCache } from '../../../shared/design-system-next/hooks/listUiCache';

const listeners = new Map<string, Set<() => void>>();

export function groupByCacheKey(pathname: string): string {
  return `groupBy:${pathname}`;
}

/** Clears the saved group-by for a page and resets any mounted page using it. Called by `useFilters().resetFilters`. */
export function resetGroupBy(pathname: string): void {
  const key = groupByCacheKey(pathname);
  clearListUiCache(key);
  listeners.get(key)?.forEach((fn) => fn());
}

/**
 * Group-by state that survives list → detail → back (memory + sessionStorage) and is cleared by the
 * page's Reset Filters button (via `useFilters`).
 */
export function useGroupBy<T>(initial: T) {
  const { pathname } = useLocation();
  const key = groupByCacheKey(pathname);
  const initialRef = useRef(initial);
  const [value, setValue] = useCachedState<T>(key, initial);

  useEffect(() => {
    const fn = () => setValue(initialRef.current);
    let set = listeners.get(key);
    if (!set) listeners.set(key, (set = new Set()));
    set.add(fn);
    return () => {
      set!.delete(fn);
    };
  }, [key, setValue]);

  const reset = useCallback(() => resetGroupBy(pathname), [pathname]);
  return [value, setValue, reset] as const;
}
