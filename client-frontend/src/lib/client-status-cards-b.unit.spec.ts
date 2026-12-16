/**
 * Owner 2026-12-17 (status cards, direction B): "if you handle something at the admin, handle it at the
 * client as well". Six client list pages still drew their status cards with the old StatusCardNav (a tint
 * and no icon), so they would not pick up the new icon-led tiles. Each now uses the shared StatusCards
 * with the same tone and icon the admin gives that status. Values, labels and what each count means are
 * unchanged. Written before the pages were changed.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

/** value → [tone, icon]; the admin's choice for the same status (or its nearest admin equivalent). */
const PAGES: Record<string, Record<string, [string, string]>> = {
  'pages/InboundOrdersPage.tsx': {
    "''": ['neutral', 'grid'],
    "'pending_approval'": ['warning', 'hourglass'],
    "'in_progress'": ['blue', 'package-open'],
    "'completed'": ['success', 'check-check'],
    "'cancelled'": ['danger', 'circle-x'],
  },
  'pages/OutboundOrdersPage.tsx': {
    "''": ['neutral', 'grid'],
    "'pending_approval'": ['warning', 'hourglass'],
    "'in_progress'": ['blue', 'package-open'],
    "'shipped'": ['success', 'truck'],
    "'cancelled'": ['danger', 'circle-x'],
  },
  'pages/ProductsPage.tsx': {
    "'all'": ['neutral', 'grid'],
    "'in_stock'": ['success', 'package-check'],
    "'low_stock'": ['warning', 'alert'],
    "'out_of_stock'": ['danger', 'circle-x'],
  },
  'pages/ReturnsListPage.tsx': {
    "''": ['neutral', 'grid'],
    "'requested'": ['fuchsia', 'undo'],
    "'approved'": ['blue', 'shield-check'],
    "'in_progress'": ['teal', 'package-open'],
    "'completed'": ['success', 'package-check'],
    "'rejected'": ['danger', 'ban'],
    "'pending'": ['warning', 'hourglass'],
    "'receiving'": ['teal', 'package-open'],
    "'cancelled'": ['danger', 'circle-x'],
  },
  'pages/CodReportsPage.tsx': {
    "''": ['neutral', 'grid'],
    "'pending'": ['warning', 'hourglass'],
    "'collected'": ['info', 'wallet'],
    "'remitted'": ['success', 'send'],
    "'settled'": ['teal', 'handshake'],
  },
  'pages/InvoicesPage.tsx': {
    "''": ['neutral', 'grid'],
    "'unpaid'": ['warning', 'hourglass'],
    "'paid'": ['success', 'circle-check'],
    "'cancelled'": ['danger', 'circle-x'],
  },
};

describe('client list pages use the shared status cards (direction B)', () => {
  for (const [page, statuses] of Object.entries(PAGES)) {
    const src = read(page);

    it(`${page}: the shared StatusCards, not the old StatusCardNav`, () => {
      expect(src).not.toContain('StatusCardNav');
      expect(src).not.toContain('STATUS_CARD_TONES');
      expect(src).toMatch(/import \{[^}]*\bStatusCards\b[^}]*\} from '@ds5'/);
      expect(src).toMatch(/<StatusCards\s/);
      // The strip is named for screen readers, in the page's language.
      expect(src).toMatch(/<StatusCards[\s\S]{0,200}label=\{isArabic \? 'الحالات' : 'Statuses'\}/);
    });

    for (const [value, [tone, icon]] of Object.entries(statuses)) {
      it(`${page}: ${value} keeps its value and gets the admin's tone (${tone}) and icon (${icon})`, () => {
        const card = new RegExp(`value: ${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')},[^\\n]*tone: '${tone}', icon: '${icon}'`);
        expect(src).toMatch(card);
      });
    }
  }

  it('a count not known yet shows the dash, as before (null, not undefined, in the shared cards)', () => {
    for (const page of ['pages/InboundOrdersPage.tsx', 'pages/OutboundOrdersPage.tsx']) {
      expect(read(page)).toMatch(/count: cardCounts\?\.\[''\] \?\? null/);
    }
  });

  it('Returns: only the selected card has a count; the others keep the dash', () => {
    const src = read('pages/ReturnsListPage.tsx');
    expect(src).toMatch(/const countOf = \(v: string\) => \(status === v \? totalCount : null\)/);
    expect(src).not.toMatch(/: undefined,/);
  });

  it('COD reports: each card keeps its explanation as the hover text', () => {
    const src = read('pages/CodReportsPage.tsx');
    expect(src).not.toContain('description:');
    expect((src.match(/title: isArabic \?/g) ?? []).length).toBe(5);
  });
});
