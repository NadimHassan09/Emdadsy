// @vitest-environment jsdom
/**
 * Owner 2026-12-16: on a phone the filter bar (search, drop-downs, More filters, QR) was taller than the
 * status cards. Below 640px the drop-downs open from one Filters button; desktop is unchanged.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { FilterBar } from '@ds5';

afterEach(cleanup);
const css = readFileSync(resolve(__dirname, '../../../shared/ds5/ds5-fixes.css'), 'utf8');

function bar(chips = 0) {
  return render(
    <FilterBar
      search={{ value: '', onChange: () => undefined, placeholder: 'Search', label: 'Search' }}
      quick={<select aria-label="Client"><option>all</option></select>}
      onMore={() => undefined}
      right={<button type="button">Scan QR</button>}
      chips={Array.from({ length: chips }, (_, i) => ({ key: `k${i}`, label: 'Client', value: `C${i}`, onRemove: () => undefined }))}
    />,
  );
}

describe('filter bar on a phone', () => {
  it('FB1 one Filters button controls the drop-downs; it starts closed and toggles', () => {
    bar();
    const toggle = screen.getByRole('button', { name: /Filters/ });
    const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!;
    expect(panel).toContainElement(screen.getByRole('combobox', { name: 'Client' }));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('search')).toHaveAttribute('data-filters-open', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('search')).toHaveAttribute('data-filters-open', 'true');
  });

  it('FB2 the button shows how many filters are on (they also stay visible as chips)', () => {
    bar(2);
    expect(screen.getByRole('button', { name: /Filters/ })).toHaveTextContent('2');
    expect(screen.getAllByText(/C\d/)).toHaveLength(2);
  });

  it('FB3 the CSS: desktop shows the filters and hides the button; below 640px the filters wait for the button', () => {
    expect(css).toMatch(/\.ed-filter-quick \{ display: contents; \}/);
    expect(css).toMatch(/\.ed-filter-toggle \{ display: none; \}/);
    const phone = css.slice(css.indexOf('@media (max-width: 639.98px)'));
    expect(phone).toMatch(/\.ed-filter-quick \{ display: none; \}/);
    expect(phone).toMatch(/\[data-filters-open='true'\] \.ed-filter-quick/);
    expect(phone).toMatch(/\.ed-filter-toggle \{ display: inline-flex;/);
  });
});
