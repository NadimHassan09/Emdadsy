/**
 * Owner report 2026-12-12 (client portal, inbound + outbound lists): the status cards showed "—" until
 * the card was clicked, because each count came from the list total of the filter in use. The counts
 * now come from the API's statusCounts (every status, whatever card is selected), folded into the four
 * client groups. The Export button in the selection bar repeated the one at the top and is gone.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { clientInboundCardCounts } from './client-inbound-status';
import { clientOutboundCardCounts } from './client-outbound-status';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

describe('client outbound status cards', () => {
  it('every card has its count, folded from the raw statuses like the rows are', () => {
    const counts = clientOutboundCardCounts({
      all: 48,
      pending_approval: 2,
      draft: 1,
      picking: 3,
      ready_to_ship: 1,
      out_for_delivery: 2,
      returned: 1,
      shipped: 5,
      delivered: 30,
      cancelled: 3,
    });
    expect(counts).toEqual({ '': 48, pending_approval: 2, in_progress: 8, shipped: 35, cancelled: 3 });
  });

  it('a status the portal does not know yet is counted where its rows show (In progress)', () => {
    expect(clientOutboundCardCounts({ all: 4, some_new_status: 4 })).toEqual({
      '': 4,
      pending_approval: 0,
      in_progress: 4,
      shipped: 0,
      cancelled: 0,
    });
  });

  it('no data yet (loading) gives no counts, so the cards show the placeholder only while loading', () => {
    expect(clientOutboundCardCounts(undefined)).toBeNull();
  });

  it('a company with no orders shows zeros, not the placeholder', () => {
    expect(clientOutboundCardCounts({ all: 0 })).toEqual({ '': 0, pending_approval: 0, in_progress: 0, shipped: 0, cancelled: 0 });
  });
});

describe('client inbound status cards', () => {
  it('every card has its count', () => {
    expect(
      clientInboundCardCounts({ all: 10, pending_approval: 1, draft: 1, confirmed: 2, partially_received: 1, completed: 4, cancelled: 1 }),
    ).toEqual({ '': 10, pending_approval: 1, in_progress: 4, completed: 4, cancelled: 1 });
    expect(clientInboundCardCounts(undefined)).toBeNull();
  });
});

describe('the list pages', () => {
  for (const [page, fn] of [
    ['pages/OutboundOrdersPage.tsx', 'clientOutboundCardCounts'],
    ['pages/InboundOrdersPage.tsx', 'clientInboundCardCounts'],
  ] as const) {
    const src = read(page);

    it(`${page}: the cards read the status counts, not the total of the card in use`, () => {
      expect(src).toContain(fn);
      expect(src).toContain('statusCounts');
      expect(src).not.toMatch(/count: appliedFilters\.status === /);
    });

    it(`${page}: the selection bar has no second Export button; the top Export takes the selection`, () => {
      // One button opens the export dialog: the one in the page header.
      expect(src.match(/setExportOpen\(true\)/g) ?? []).toHaveLength(1);
      expect(src).toMatch(/selectedIds\.size > 0 \? Array\.from\(selectedIds\)/);
    });

    it(`${page}: nothing but table parts inside <table> (the selection note sat in the header row)`, () => {
      const table = src.slice(src.indexOf('<table'), src.indexOf('<thead'));
      expect(table).not.toContain('<div');
    });
  }
});
