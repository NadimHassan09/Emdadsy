// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, Route, Routes, useNavigate, useSearchParams } from 'react-router-dom';

import { clearListUiCache } from '../../../shared/design-system-next/hooks/listUiCache';
import { useFilters } from './useFilters';
import { forgetVisitedAddresses, useFiltersFromAddress } from './useFiltersFromAddress';

/**
 * P-005 (D-157): the client chose a client, opened "محاولة فشل التسليم", opened an order and came back: the client
 * filter was "الكل". The address held only the status, and reading it again replaced every remembered filter.
 */
const DEFAULTS = { status: '', companyId: '' };

function List() {
  const { appliedFilters, applyPatch } = useFilters(DEFAULTS);
  const [, setSearch] = useSearchParams();
  const markOwn = useFiltersFromAddress((params) => {
    if (params.has('status')) applyPatch({ ...DEFAULTS, status: params.get('status') ?? '', companyId: params.get('companyId') ?? '' });
  });
  const navigate = useNavigate();
  return (
    <div>
      <output>{`${appliedFilters.status}|${appliedFilters.companyId}`}</output>
      <button onClick={() => applyPatch({ companyId: 'glow' })}>client</button>
      <button
        onClick={() => {
          applyPatch({ status: 'failed' });
          markOwn('status=failed');
          setSearch({ status: 'failed' }, { replace: true });
        }}
      >
        failed attempts
      </button>
      <button onClick={() => navigate('/list/1')}>open</button>
    </div>
  );
}

type Router = { navigate: (to: string | number) => void };

function start(first: string): Router {
  const router = {} as Router;
  function Shell() {
    const navigate = useNavigate();
    router.navigate = (to) => navigate(to as never);
    return (
      <Routes>
        <Route path="/list" element={<List />} />
        <Route path="/list/1" element={<Link to="/list">page back link</Link>} />
        <Route path="/home" element={<p>home</p>} />
      </Routes>
    );
  }
  render(
    <MemoryRouter initialEntries={[first]}>
      <Shell />
    </MemoryRouter>,
  );
  return router;
}
const click = (name: string) => act(async () => screen.getByText(name).click());
const go = (router: Router, to: string | number) => act(async () => router.navigate(to));
const filters = () => screen.getByRole('status').textContent;

beforeEach(() => {
  forgetVisitedAddresses();
  sessionStorage.clear();
  for (const k of ['filters:/list:draft', 'filters:/list:applied', 'filtersAddress:/list']) clearListUiCache(k);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('P-005 filters stay when coming back to a list', () => {
  it('the client’s steps: failed attempts chosen on the page, client chosen, order opened, browser Back', async () => {
    const router = start('/list');
    await click('failed attempts');
    await click('client');
    expect(filters()).toBe('failed|glow');
    await click('open');
    await go(router, -1);
    expect(filters()).toBe('failed|glow');
  });

  it('the same after opening the list from a dashboard card', async () => {
    const router = start('/home');
    await go(router, '/list?status=failed');
    await click('client');
    await click('open');
    await go(router, -1);
    expect(filters()).toBe('failed|glow');
    // And a second time.
    await click('open');
    await go(router, -1);
    expect(filters()).toBe('failed|glow');
  });

  it('the page’s own back link keeps them too', async () => {
    start('/list?status=failed');
    await click('client');
    await click('open');
    await click('page back link');
    expect(filters()).toBe('failed|glow');
  });

  it('a new click on a dashboard card opens a clean list, even the same card', async () => {
    const router = start('/home');
    await go(router, '/list?status=failed');
    await click('client');
    await go(router, '/home');
    await go(router, '/list?status=failed');
    expect(filters()).toBe('failed|');
  });

  it('the same card clicked again while its list is open opens it clean', async () => {
    const router = start('/home');
    await go(router, '/list?status=failed');
    await click('client');
    await go(router, '/list?status=failed');
    expect(filters()).toBe('failed|');
  });

  it('a link to the status the page itself just wrote is a new link too', async () => {
    const router = start('/list');
    await click('failed attempts');
    await click('client');
    await go(router, '/list?status=failed');
    expect(filters()).toBe('failed|');
  });

  it('Back past the page back link still keeps the client', async () => {
    const router = start('/home');
    await go(router, '/list?status=failed');
    await click('client');
    await click('open');
    await click('page back link');
    await go(router, -2);
    expect(filters()).toBe('failed|glow');
  });

  it('Back to an older card shows that card, not the filters of the newer one', async () => {
    const router = start('/home');
    await go(router, '/list?status=failed');
    await go(router, '/home');
    await go(router, '/list?status=delivered');
    await click('client');
    await go(router, -2);
    expect(filters()).toBe('failed|');
  });

  it('a page reload keeps the filters, a pasted address opens clean', async () => {
    const nav = vi.spyOn(performance, 'getEntriesByType');
    start('/list?status=failed');
    await click('client');
    cleanup();

    forgetVisitedAddresses({ keepSaved: true });
    nav.mockReturnValue([{ type: 'reload' }] as never);
    start('/list?status=failed');
    expect(filters()).toMatch(/^failed\|/);
    cleanup();

    forgetVisitedAddresses({ keepSaved: true });
    nav.mockReturnValue([{ type: 'navigate' }] as never);
    start('/list?status=failed');
    expect(filters()).toBe('failed|');
  });
});
