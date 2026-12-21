import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** D-155 (client 2026-12-21): the client portal has the admin portal's fonts and sizes, on phone and desktop. */
const read = (p: string) => readFileSync(resolve(__dirname, '../../..', p), 'utf8').replace(/\r\n/g, '\n');
const adminCss = read('frontend/src/styles.css');
const clientCss = read('client-frontend/src/index.css');
const match = read('client-frontend/src/styles/admin-match.css');
const ds5 = read('shared/ds5/ds5.css');
const fixes = read('shared/ds5/ds5-fixes.css');

const token = (css: string, name: string) => css.match(new RegExp(`${name}:([^;]+);`))![1].replace(/\s+/g, ' ').trim();
const rule = (css: string, selector: string) => css.slice(css.indexOf(`${selector} {`)).match(/\{([^}]*)\}/)![1];
const value = (body: string, prop: string) => body.match(new RegExp(`(?:^|[\\s;])${prop}:\\s*([^;]+);`))?.[1].trim();

const phone = match.slice(match.indexOf('@media'));
const desktop = match.slice(0, match.indexOf('@media'));
const T = '#client-portal-root main table:not(.ed-table, [data-sheet], .ed-doc *)';
const PILL = '#client-portal-root main [data-ui="status-badge"]';

describe('D-155 fonts', () => {
  it('both portals name the same fonts', () => {
    for (const name of ['--font-sans', '--font-arabic']) expect(token(clientCss, name)).toBe(token(adminCss, name));
  });

  it('neither page downloads a web font from another site', () => {
    for (const page of ['frontend/index.html', 'client-frontend/index.html']) {
      expect(read(page)).not.toMatch(/fonts\.googleapis|fonts\.gstatic/);
    }
  });

  it('client pages have the design system base text, as admin pages do', () => {
    expect(read('client-frontend/src/components/PortalLayout.tsx')).toMatch(/className="ed-scope">\s*<Suspense/);
  });
});

describe('D-155 table and status label sizes equal the design system', () => {
  it('desktop', () => {
    const th = rule(ds5, '.ed-table th');
    for (const prop of ['height', 'font-size', 'font-weight']) expect(value(rule(desktop, `${T} thead th`), prop)).toBe(value(th, prop));
    expect(value(rule(desktop, T), 'font-size')).toBe(value(rule(ds5, '.ed-table'), 'font-size'));
    expect(value(rule(desktop, `${T} tbody td`), 'height')).toBe(value(rule(ds5, '.ed-table td'), 'height'));
    expect(value(rule(desktop, `${T} tbody .text-xs`), 'font-size')).toBe(value(rule(ds5, '.ed-cell-sub'), 'font-size'));
    for (const prop of ['height', 'padding', 'font-size', 'line-height', 'font-weight']) {
      expect(value(rule(desktop, PILL), prop)).toBe(value(rule(ds5, '.ed-pill'), prop));
    }
  });

  it('phone', () => {
    const small = fixes.match(/\.ed-table th, \.ed-cell-sub[^{]*\{([^}]*)\}/)![1];
    const pill = fixes.match(/\n\s+\.ed-pill \{([^}]*)\}/)![1];
    for (const prop of ['font-size', 'line-height']) {
      expect(value(rule(phone, `${T} thead th`), prop)).toBe(value(small, prop));
      expect(value(rule(phone, `${T} tbody .text-xs`), prop)).toBe(value(small, prop));
      expect(value(rule(phone, PILL), prop)).toBe(value(pill, prop));
    }
  });
});

it('printed settlements and invoices keep the document sizes', () => {
  expect(clientCss).toContain("@import './styles/admin-match.css' screen;");
  for (const line of match.split('\n').filter((l) => l.includes('main table'))) expect(line).toContain('.ed-doc *');
});
