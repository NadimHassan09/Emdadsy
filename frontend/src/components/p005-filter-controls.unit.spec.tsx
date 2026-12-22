// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { FilterBar, type FilterChip } from '@ds5';
import { Combobox } from './Combobox';
import { ClientFilterSelect } from './ClientFilterSelect';

beforeAll(() => {
  if (typeof (window as unknown as { PointerEvent?: unknown }).PointerEvent === 'undefined') {
    (window as unknown as { PointerEvent: unknown }).PointerEvent = class extends MouseEvent {};
  }
});
afterEach(cleanup);

const CLIENTS = [
  { id: 'c1', name: 'Glow Mart' },
  { id: 'c2', name: 'Mr Zakaria' },
  { id: 'c3', name: 'دار العطور' },
];
const tap = (el: HTMLElement) => {
  fireEvent.pointerDown(el, { clientX: 5, clientY: 5 });
  fireEvent.pointerUp(el, { clientX: 5, clientY: 5 });
};

/** P-005 (D-157): "عند ضغطي على فلتر التاريخ مثلا او العميل ... يدخلني الى نفس الفلتر". */
describe('P-005 a filter tag opens only its own filter', () => {
  function Bar({ onRemove = vi.fn() }: { onRemove?: () => void }) {
    const [from, setFrom] = useState('2026-12-15');
    const chips: FilterChip[] = [
      { key: 'search', label: 'Search', value: 'x', onRemove: vi.fn() },
      ...(from ? [{ key: 'dates', label: 'Shipping date', value: from, onRemove }] : []),
    ];
    return (
      <FilterBar
        chips={chips}
        onMore={vi.fn()}
        chipEditors={{
          dates: (close) => (
            <>
              <input aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} />
              <button onClick={close}>Done</button>
            </>
          ),
        }}
      />
    );
  }

  it('a tap on the tag opens that filter alone, a second tap closes it', () => {
    render(<Bar />);
    const tag = screen.getByRole('button', { name: /Shipping date: 2026-12-15/ });
    expect(tag).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(tag);
    expect(within(screen.getByRole('dialog', { name: 'Shipping date' })).getByLabelText('From')).toBeVisible();
    fireEvent.click(tag);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the filter stays open while its value is emptied to type another one', () => {
    render(<Bar />);
    fireEvent.click(screen.getByRole('button', { name: /^Shipping date:/ }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '' } });
    expect(screen.getByLabelText('From')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-20' } });
    fireEvent.click(screen.getByText('Done'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /Shipping date: 2026-12-20/ })).toBeInTheDocument();
  });

  it('the x still only removes the filter', () => {
    const onRemove = vi.fn();
    render(<Bar onRemove={onRemove} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Shipping date filter' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a tag that came back after its value was emptied still closes its filter', () => {
    render(<Bar />);
    fireEvent.click(screen.getByRole('button', { name: /^Shipping date:/ }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-20' } });
    const tag = screen.getByRole('button', { name: /^Shipping date:/ });
    fireEvent.pointerDown(tag);
    fireEvent.click(tag);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('removing the tag, or resetting all, closes its open filter', () => {
    render(<Bar />);
    fireEvent.click(screen.getByRole('button', { name: /^Shipping date:/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Shipping date filter' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closing with a key gives the focus back to the tag; focus that goes elsewhere closes the filter', () => {
    render(
      <>
        <Bar />
        <button>elsewhere</button>
      </>,
    );
    const tag = screen.getByRole('button', { name: /^Shipping date:/ });
    fireEvent.click(tag);
    fireEvent.keyDown(screen.getByLabelText('From'), { key: 'Enter' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(tag).toHaveFocus();
    fireEvent.click(tag);
    act(() => screen.getByText('elsewhere').focus());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a tag without its own filter stays plain text, so it never looks clickable', () => {
    render(<Bar />);
    expect(screen.queryByRole('button', { name: /^Search:/ })).toBeNull();
  });
});

/** P-005: "SEARCH BY NAME NOT EXISTS AND THE POPOFF WINDOW IS NATURAL WITHOUT ANY DESIGN". */
describe('P-005 the client list is searched by name', () => {
  const setup = (props: Partial<Parameters<typeof ClientFilterSelect>[0]> = {}) => {
    const onChange = vi.fn();
    render(<ClientFilterSelect label="العميل" allLabel="كل العملاء" clients={CLIENTS} value="" onChange={onChange} {...props} />);
    return { onChange, input: screen.getByRole('combobox', { name: 'العميل' }) };
  };

  it('typing part of a name leaves the matches, a tap picks the client', () => {
    const { onChange, input } = setup();
    fireEvent.focus(input);
    expect(screen.getAllByRole('option')).toHaveLength(4);
    fireEvent.change(input, { target: { value: 'zak' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Mr Zakaria']);
    tap(screen.getByRole('option'));
    expect(onChange).toHaveBeenCalledWith('c2');
  });

  it('Arabic names are found, and "no match" is said in Arabic', () => {
    document.documentElement.dir = 'rtl';
    const { input } = setup();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'عطور' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.getByRole('listbox')).toHaveTextContent('لا توجد نتائج');
    document.documentElement.dir = '';
  });

  it('shows the chosen client, and "all clients" goes back to everyone', () => {
    const { onChange, input } = setup({ value: 'c1' });
    expect(input).toHaveValue('Glow Mart');
    fireEvent.focus(input);
    tap(screen.getByRole('option', { name: 'كل العملاء' }));
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('opens on the chosen client, so Enter keeps it; after typing, Enter picks the first match', () => {
    const { onChange, input } = setup({ value: 'c2' });
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('c2');
    fireEvent.click(input);
    fireEvent.change(input, { target: { value: 'glow' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('c1');
  });

  const marked = (el: HTMLInputElement) => el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0);

  it('inside a tag the list is open and the name is marked, so typing replaces it', () => {
    render(
      <ClientFilterSelect inTag label="Client" allLabel="All clients" clients={CLIENTS} value="c1" onChange={() => undefined} />,
    );
    const input = screen.getByRole('combobox') as HTMLInputElement;
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(marked(input)).toBe(CLIENTS.find((c) => c.id === 'c1')!.name);
  });

  it('a second click after a choice marks the name again', () => {
    const { input } = setup({ value: 'c1' });
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    (input as HTMLInputElement).setSelectionRange(0, 0);
    fireEvent.click(input);
    expect(marked(input as HTMLInputElement)).toBe(CLIENTS.find((c) => c.id === 'c1')!.name);
  });

  it('Tab leaves the field and closes the list', () => {
    const { input } = setup();
    fireEvent.focus(input);
    act(() => void fireEvent.keyDown(input, { key: 'Tab' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

/** Neon's review: the box is shared by many forms, so what they relied on must hold. */
describe('P-005 the shared search box in the other forms', () => {
  const AREAS = [
    { value: 'a', label: 'Damascus city' },
    { value: 'b', label: 'Damascus' },
    { value: 'c', label: 'Damascus Rural' },
  ];
  const marked = (el: HTMLInputElement) => el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0);
  const box = () => screen.getByRole('textbox') as HTMLInputElement;

  it('after typing, Enter picks the first match, not the old choice further down', () => {
    const onChange = vi.fn();
    render(<Combobox value="c" onChange={onChange} options={AREAS} />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: 'dama' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('a');
  });

  it('a mouse click on a filled box marks the text, also when the browser moved the caret', () => {
    render(<Combobox value="b" onChange={vi.fn()} options={AREAS} />);
    fireEvent.pointerDown(box());
    act(() => box().focus());
    box().setSelectionRange(3, 3); // what the browser does with the mouse press
    fireEvent.click(box());
    expect(marked(box())).toBe('Damascus');
  });

  it('a second click while it is open leaves the caret where it was put', () => {
    render(<Combobox value="b" onChange={vi.fn()} options={AREAS} />);
    act(() => box().focus());
    fireEvent.pointerDown(box());
    box().setSelectionRange(3, 3);
    fireEvent.click(box());
    expect(marked(box())).toBe('');
  });

  it('names that arrive after it opened: the choice is shown and Enter keeps it', () => {
    const onChange = vi.fn();
    const ui = (clients: typeof CLIENTS | undefined) => (
      <ClientFilterSelect inTag label="Client" allLabel="All clients" clients={clients} value="c2" onChange={onChange} />
    );
    const { rerender } = render(ui(undefined));
    rerender(ui(CLIENTS));
    const input = screen.getByRole('combobox') as HTMLInputElement;
    expect(input.value).toBe('Mr Zakaria');
    expect(marked(input)).toBe('Mr Zakaria');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('c2');
  });

  it('Tab tells a server-side search that the search ended', () => {
    const onSearch = vi.fn();
    render(<Combobox value="" onChange={vi.fn()} options={AREAS} onSearchQueryChange={onSearch} />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: 'dam' } });
    fireEvent.keyDown(box(), { key: 'Tab' });
    expect(onSearch).toHaveBeenLastCalledWith('');
  });

  it('the full name typed again picks that very option', () => {
    const onChange = vi.fn();
    render(<Combobox value="b" onChange={onChange} options={AREAS} />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: 'Damascu' } });
    fireEvent.change(box(), { target: { value: 'damascus' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('b');
  });

  it('a free-text box: passing through it, or a click outside, never replaces its value', () => {
    const onChange = vi.fn();
    render(<Combobox value="b" onChange={onChange} options={AREAS} allowCustomValue />);
    fireEvent.focus(box());
    fireEvent.keyDown(box(), { key: 'Tab' });
    fireEvent.focus(box());
    fireEvent.pointerDown(document.body);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a free-text box holding its own value still offers the options', () => {
    render(<Combobox value="Somewhere" onChange={vi.fn()} options={AREAS} allowCustomValue />);
    fireEvent.focus(box());
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });

  it('a click outside also ends a server-side search', () => {
    const onSearch = vi.fn();
    render(<Combobox value="" onChange={vi.fn()} options={AREAS} onSearchQueryChange={onSearch} />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: 'zzz' } });
    fireEvent.pointerDown(document.body);
    expect(onSearch).toHaveBeenLastCalledWith('');
  });

  it.each([false, true])('the x after typing empties the box and offers everything again (free text: %s)', (allowCustomValue) => {
    function Held() {
      const [v, setV] = useState('b');
      return (
        <>
          <Combobox value={v} onChange={setV} options={AREAS} allowCustomValue={allowCustomValue} />
          <output>{v}</output>
        </>
      );
    }
    render(<Held />);
    act(() => box().focus());
    fireEvent.change(box(), { target: { value: 'rural' } });
    const x = screen.getByRole('button', { name: /clear/i });
    if (fireEvent.mouseDown(x)) act(() => x.focus()); // what a real press does
    fireEvent.click(x);
    expect(box().value).toBe('');
    expect(screen.getAllByRole('option')).toHaveLength(3);
    fireEvent.pointerDown(document.body);
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('a disabled box never opens by itself', () => {
    render(<Combobox value="" onChange={vi.fn()} options={AREAS} autoFocus disabled dropdownInFlow />);
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

describe('P-005 every admin page follows the rule', () => {
  const root = resolve(__dirname, '../pages');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(n) && !/spec/.test(n) ? [p] : [];
    });
  // Not routed any more (kept for its tests).
  const pages = files(root).filter((p) => !p.endsWith('OmsDashboardPage.tsx'));
  const LIST = /\{\(?(companies|companyList|clientRows|clientOptions|clientFilterOptions|companies\w*\.data|companiesQuery\.data)[^\n]*\.map\(\(\w+\) => \(\s*<option/;

  it.each(pages.map((p) => [p.slice(root.length + 1).replace(/\\/g, '/'), p]))('%s has no plain client list', (_n, p) => {
    expect(readFileSync(p, 'utf8')).not.toMatch(LIST);
  });

  it('a page with a client tag can change the client from the tag', () => {
    const missing = pages
      .filter((p) => {
        const src = readFileSync(p, 'utf8');
        const clientChip = /key: '(client|companyId)',[^}]{0,220}(onRemove|display)/.test(src) || /key: 'companyId', label/.test(src);
        return /<FilterBar/.test(src) && clientChip && !/chipEditors=/.test(src);
      })
      .map((p) => p.slice(root.length + 1));
    expect(missing).toEqual([]);
  });

  it('the client filter inside a side panel is the same field too', () => {
    for (const page of ['returns/ReturnsListPage.tsx', 'cycle-count/CycleCountListPage.tsx']) {
      const panel = readFileSync(join(root, page), 'utf8').split('<Sheet open={moreOpen}')[1]!.split('</Sheet>')[0]!;
      expect(panel, page).toContain('<ClientFilterSelect');
      expect(panel, page).not.toContain('<Combobox');
    }
  });

  // The search box and on/off choices have nothing to pick: their tag only has its x.
  const PLAIN = new Set(['search', 'internal', 'inactive', 'id', 'needs-measuring']);
  it.each(pages.map((p) => [p.slice(root.length + 1).replace(/\\/g, '/'), p]))('%s: every tag that is a choice opens it', (name, p) => {
    if (name === 'QuickDirectedOutboundPage.tsx') return; // not routed
    const missing = readFileSync(p, 'utf8')
      .split(/(?=export function )/)
      .filter((part) => part.includes('<FilterBar'))
      .flatMap((part) => {
        const editors = part.split('chipEditors={')[1]?.split(/\n\s*(resetLabel|onResetAll|resultCount)=/)[0] ?? '';
        const tags = [...part.matchAll(/key: '([\w-]+)',(?:(?!key: ')[\s\S]){0,400}?onRemove/g)].map((m) => m[1]!);
        return tags.filter((key) => !PLAIN.has(key) && !new RegExp(`\\b${key}: \\(`).test(editors));
      });
    expect(missing).toEqual([]);
  });

  it('OMS returns can be filtered by client', () => {
    const src = readFileSync(join(root, 'OmsCodReturnsPages.tsx'), 'utf8').split('export function OmsReturnsPage')[1]!;
    expect(src).toMatch(/quick=\{[\s\S]{0,900}<ClientFilterSelect/);
  });
});
