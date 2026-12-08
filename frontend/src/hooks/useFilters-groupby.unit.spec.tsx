// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { clearListUiCache, readListUiCache } from '../../../shared/design-system-next/hooks/listUiCache';
import { useFilters } from './useFilters';
import { useGroupBy } from './useGroupBy';

const INITIAL = { search: '' };

function wrapper(path: string) {
  return ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>;
}

beforeEach(() => {
  for (const p of ['/t', '/other']) {
    clearListUiCache(`groupBy:${p}`);
    clearListUiCache(`filters:${p}:draft`);
    clearListUiCache(`filters:${p}:applied`);
  }
});
afterEach(cleanup);

describe('group-by stays until Reset Filters', () => {
  it('survives an unmount and remount on the same pathname, not on another page', () => {
    const w = wrapper('/t');
    const first = renderHook(() => useGroupBy<string[]>([]), { wrapper: w });
    act(() => first.result.current[1](['client', 'city']));
    first.unmount();
    const second = renderHook(() => useGroupBy<string[]>([]), { wrapper: w });
    expect(second.result.current[0]).toEqual(['client', 'city']);
    second.unmount();
    const other = renderHook(() => useGroupBy<string[]>([]), { wrapper: wrapper('/other') });
    expect(other.result.current[0]).toEqual([]);
  });

  it('useFilters.resetFilters clears the filters and the mounted group-by plus its cache', () => {
    const w = wrapper('/t');
    const { result } = renderHook(
      () => ({ f: useFilters(INITIAL), g: useGroupBy<string[]>([]) }),
      { wrapper: w },
    );
    act(() => {
      result.current.f.applyPatch({ search: 'abc' });
      result.current.g[1](['status']);
    });
    expect(result.current.f.appliedFilters.search).toBe('abc');
    expect(result.current.g[0]).toEqual(['status']);
    expect(readListUiCache('groupBy:/t')).toEqual(['status']);

    act(() => result.current.f.resetFilters());
    expect(result.current.f.appliedFilters.search).toBe('');
    expect(result.current.g[0]).toEqual([]);
    expect(readListUiCache('groupBy:/t')).toEqual([]);
  });

  it('after a reset, a remount starts with no group-by', () => {
    const w = wrapper('/t');
    const a = renderHook(() => ({ f: useFilters(INITIAL), g: useGroupBy<string[]>([]) }), { wrapper: w });
    act(() => a.result.current.g[1](['city']));
    act(() => a.result.current.f.resetFilters());
    a.unmount();
    const b = renderHook(() => useGroupBy<string[]>([]), { wrapper: w });
    expect(b.result.current[0]).toEqual([]);
  });
});
