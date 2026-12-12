// @vitest-environment jsdom
/**
 * Owner report 2026-12-12 (admin OMS orders, Group by): every group and subgroup header gets a box
 * that selects all of its orders (no ticking them one by one), and the groups are colour-coded so the
 * eye can follow a group down the list. Colour is never the only cue: the header keeps its name.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { DataTable } from '@ds5';

afterEach(cleanup);

type Row = { id: string; client: string; product: string };
const ROWS: Row[] = [
  { id: '1', client: 'Acme', product: 'Mug' },
  { id: '2', client: 'Acme', product: 'Mug' },
  { id: '3', client: 'Acme', product: 'Pen' },
  { id: '4', client: 'Beta', product: 'Pen' },
  { id: '5', client: 'Gamma', product: 'Cap' },
];

function Table({ rows = ROWS, levels = 2, selectable = true }: { rows?: Row[]; levels?: 1 | 2; selectable?: boolean }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  return (
    <>
      <output data-testid="selected">{[...selected].sort().join(',')}</output>
      <DataTable
        columns={[{ key: 'id', label: 'Id', render: (r: Row) => r.id }]}
        rows={rows}
        rowKey={(r) => r.id}
        rowLabel={(r) => `Order ${r.id}`}
        groupBy={(r) => (levels === 2 ? [r.client, r.product] : r.client)}
        selection={
          selectable
            ? {
                selected,
                onToggle: (id, on) =>
                  setSelected((prev) => {
                    const next = new Set(prev);
                    if (on) next.add(id);
                    else next.delete(id);
                    return next;
                  }),
                onToggleAll: (on) => setSelected(on ? new Set(rows.map((r) => r.id)) : new Set()),
              }
            : undefined
        }
      />
    </>
  );
}

const groupBox = (level: number, index: number) =>
  within(screen.getAllByTestId(`table-group-${level}`)[index]).getByRole('checkbox') as HTMLInputElement;
const selected = () => screen.getByTestId('selected').textContent;

describe('group-by: select a whole group', () => {
  it('G1 every group and subgroup header has a box named after its group', () => {
    render(<Table />);
    expect(screen.getAllByTestId('table-group-0')).toHaveLength(3);
    expect(screen.getAllByTestId('table-group-1')).toHaveLength(4);
    expect(groupBox(0, 0)).toHaveAccessibleName(/Acme/);
    expect(groupBox(1, 1)).toHaveAccessibleName(/Pen/);
  });

  it('G2 the group box selects every order of the group, and only those; again clears them', () => {
    render(<Table />);
    fireEvent.click(groupBox(0, 0));
    expect(selected()).toBe('1,2,3');
    expect(groupBox(0, 0).checked).toBe(true);
    expect(groupBox(1, 0).checked).toBe(true); // its subgroups follow
    expect(groupBox(0, 1).checked).toBe(false);
    fireEvent.click(groupBox(0, 0));
    expect(selected()).toBe('');
  });

  it('G3 a subgroup box selects its own orders; the parent then shows partly selected', () => {
    render(<Table />);
    fireEvent.click(groupBox(1, 0)); // Acme / Mug
    expect(selected()).toBe('1,2');
    expect(groupBox(0, 0).checked).toBe(false);
    expect(groupBox(0, 0).indeterminate).toBe(true);
    fireEvent.click(groupBox(0, 0)); // partly selected → select the rest
    expect(selected()).toBe('1,2,3');
  });

  it('G4 ticking every order by hand ticks the group box too', () => {
    render(<Table />);
    for (const name of ['Select Order 1', 'Select Order 2', 'Select Order 3']) fireEvent.click(screen.getByRole('checkbox', { name }));
    expect(groupBox(0, 0).checked).toBe(true);
    expect(groupBox(0, 0).indeterminate).toBe(false);
  });

  it('G5 one level works the same', () => {
    render(<Table levels={1} />);
    fireEvent.click(groupBox(0, 1)); // Beta
    expect(selected()).toBe('4');
  });

  it('G7 the boxes step in with their level (a tree), not one column; level 0 lines up with the rows', () => {
    render(<Table />);
    const inset = (el: HTMLElement) => parseInt((el.querySelector('td') as HTMLElement).style.paddingInlineStart, 10);
    const top = inset(screen.getAllByTestId('table-group-0')[0]);
    const sub = inset(screen.getAllByTestId('table-group-1')[0]);
    expect(top).toBe(16); // same as a row's checkbox cell padding
    expect(sub).toBeGreaterThan(top);
    // The box sits inside the header's own cell, next to its name.
    const cell = screen.getAllByTestId('table-group-1')[0].querySelector('td') as HTMLElement;
    expect(within(cell).getByRole('checkbox')).toBeInTheDocument();
    expect(cell).toHaveTextContent('Mug');
  });

  it('G6 a table without selection shows no boxes in the group headers', () => {
    render(<Table selectable={false} />);
    expect(within(screen.getAllByTestId('table-group-0')[0]).queryByRole('checkbox')).toBeNull();
  });
});

describe('group-by: colour coding', () => {
  const colour = (el: HTMLElement) => el.style.getPropertyValue('--ed-grp');

  it('C1 neighbouring top-level groups get different colours; a group keeps one colour on its header, subgroups and rows', () => {
    render(<Table />);
    const [acme, beta, gamma] = screen.getAllByTestId('table-group-0');
    expect(colour(acme)).not.toBe('');
    expect(new Set([colour(acme), colour(beta), colour(gamma)]).size).toBe(3);
    const acmeSub = screen.getAllByTestId('table-group-1')[0];
    expect(colour(acmeSub)).toBe(colour(acme));
    const row3 = screen.getByRole('checkbox', { name: 'Select Order 3' }).closest('tr') as HTMLElement;
    expect(colour(row3)).toBe(colour(acme));
  });

  it('C2 the colours come from the palette tokens, not ad-hoc values', () => {
    render(<Table />);
    for (const el of screen.getAllByTestId('table-group-0')) expect(colour(el)).toMatch(/^var\(--ed-group-\d\)$/);
  });

  it('C3 more groups than colours: the palette repeats, neighbours still differ', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), client: `C${i + 1}`, product: 'P' }));
    render(<Table rows={many} levels={1} />);
    const cs = screen.getAllByTestId('table-group-0').map(colour);
    expect(cs).toHaveLength(8);
    for (let i = 1; i < cs.length; i += 1) expect(cs[i]).not.toBe(cs[i - 1]);
  });
});

/** Owner 2026-12-12: not only two levels: any depth (the OMS page groups by up to five fields). */
describe('group-by: four nested levels', () => {
  type Deep = { id: string; a: string; b: string; c: string; d: string };
  const DEEP: Deep[] = [
    { id: '1', a: 'Aleppo', b: 'Acme', c: 'Mug', d: 'Babel' },
    { id: '2', a: 'Aleppo', b: 'Acme', c: 'Mug', d: 'Babel' },
    { id: '3', a: 'Aleppo', b: 'Acme', c: 'Mug', d: 'Sila' },
    { id: '4', a: 'Aleppo', b: 'Acme', c: 'Pen', d: 'Sila' },
    { id: '5', a: 'Aleppo', b: 'Beta', c: 'Pen', d: 'Sila' },
    { id: '6', a: 'Homs', b: 'Acme', c: 'Mug', d: 'Babel' },
  ];

  function DeepTable() {
    const [sel, setSel] = useState<Set<string>>(new Set());
    return (
      <>
        <output data-testid="selected">{[...sel].sort().join(',')}</output>
        <DataTable
          columns={[{ key: 'id', label: 'Id', render: (r: Deep) => r.id }]}
          rows={DEEP}
          rowKey={(r) => r.id}
          rowLabel={(r) => `Order ${r.id}`}
          groupBy={(r) => [r.a, r.b, r.c, r.d]}
          selection={{
            selected: sel,
            onToggle: (id, on) =>
              setSel((prev) => {
                const next = new Set(prev);
                if (on) next.add(id);
                else next.delete(id);
                return next;
              }),
            onToggleAll: (on) => setSel(on ? new Set(DEEP.map((r) => r.id)) : new Set()),
          }}
        />
      </>
    );
  }

  it('D1 every header on every level has its own box with its own count', () => {
    render(<DeepTable />);
    const counts = (l: number) => screen.getAllByTestId(`table-group-${l}`).map((e) => e.textContent?.replace(/\D/g, ''));
    expect(counts(0)).toEqual(['5', '1']); // Aleppo, Homs
    expect(counts(1)).toEqual(['4', '1', '1']); // Aleppo/Acme, Aleppo/Beta, Homs/Acme
    expect(counts(2)).toEqual(['3', '1', '1', '1']);
    expect(counts(3)).toEqual(['2', '1', '1', '1', '1']);
    for (const l of [0, 1, 2, 3]) {
      for (const h of screen.getAllByTestId(`table-group-${l}`)) expect(within(h).getByRole('checkbox')).toBeInTheDocument();
    }
  });

  it('D2 the deepest box selects only its orders; every level above shows partly selected', () => {
    render(<DeepTable />);
    fireEvent.click(within(screen.getAllByTestId('table-group-3')[0]).getByRole('checkbox')); // Aleppo/Acme/Mug/Babel
    expect(screen.getByTestId('selected').textContent).toBe('1,2');
    const box = (l: number, i: number) => within(screen.getAllByTestId(`table-group-${l}`)[i]).getByRole('checkbox') as HTMLInputElement;
    expect(box(3, 0).checked).toBe(true);
    for (const l of [0, 1, 2]) expect(box(l, 0).indeterminate).toBe(true);
    expect(box(0, 1).checked || box(0, 1).indeterminate).toBe(false); // Homs untouched
  });

  it('D3 a middle level (level 2) selects its whole subtree, including the levels below it', () => {
    render(<DeepTable />);
    fireEvent.click(within(screen.getAllByTestId('table-group-2')[0]).getByRole('checkbox')); // Aleppo/Acme/Mug
    expect(screen.getByTestId('selected').textContent).toBe('1,2,3');
    for (const h of screen.getAllByTestId('table-group-3').slice(0, 2)) {
      expect((within(h).getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    }
  });

  it('D4 the same names under different parents are different groups (Homs/Acme is not Aleppo/Acme)', () => {
    render(<DeepTable />);
    fireEvent.click(within(screen.getAllByTestId('table-group-1')[2]).getByRole('checkbox')); // Homs/Acme
    expect(screen.getByTestId('selected').textContent).toBe('6');
  });

  it('D5 all four levels of a top-level group share its colour; the next top-level group has another', () => {
    render(<DeepTable />);
    const colour = (el: HTMLElement) => el.style.getPropertyValue('--ed-grp');
    const aleppo = colour(screen.getAllByTestId('table-group-0')[0]);
    for (const l of [1, 2, 3]) expect(colour(screen.getAllByTestId(`table-group-${l}`)[0])).toBe(aleppo);
    expect(colour(screen.getAllByTestId('table-group-0')[1])).not.toBe(aleppo);
  });
});
