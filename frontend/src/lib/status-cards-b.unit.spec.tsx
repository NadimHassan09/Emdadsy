/**
 * Owner 2026-12-17 (direction B, chosen with the client): status cards led by a large solid icon in the
 * status colour, the number under it in that colour, the name smaller under that; on a phone three cards a
 * row and the "all" card as a wide card on top. Whatever the number (0 … tens of millions), it stays inside
 * the card: it is sized from the card's own width, and from a million it is shown short (2.5M) with the
 * exact number still available. Written before the component change.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { StatusCards, type StatusCardItem } from '@ds5';

const item = (value: string, count?: number | null, extra: Partial<StatusCardItem> = {}): StatusCardItem => ({
  value,
  label: `L-${value || 'all'}`,
  tone: 'teal',
  icon: 'truck',
  count,
  ...extra,
});
const html = (items: StatusCardItem[], value = '') =>
  renderToStaticMarkup(<StatusCards label="Statuses" items={items} value={value} onChange={() => undefined} />);
const cards = (out: string) => [...out.matchAll(/<button[^>]*class="ed-statcard"[^>]*>/g)].map((m) => m[0]);

describe('Status cards B — counters become icon-led tiles', () => {
  it('SC1: a strip of counters is laid out as tiles, also while its counts are still loading; choices opt out', () => {
    expect(html([item('', 10), item('a', 4), item('b', 6)])).toContain('class="ed-statcards" role="group" aria-label="Statuses" data-layout="tiles"');
    // Counts not loaded yet (undefined) must not flip the strip to the plain look and back.
    expect(html([item('', undefined), item('a', undefined)])).toContain('data-layout="tiles"');
    // ShippingMethodStageCard: two choices with a description and no count, marked layout="cards".
    const choices = renderToStaticMarkup(
      <StatusCards label="Method" layout="cards" value="" onChange={() => undefined}
        items={[item('manual', undefined, { sub: 'long text' }), item('carrier', undefined, { sub: 'long text' })]} />,
    );
    expect(choices).not.toContain('data-layout');
    expect(choices).not.toContain('--n');
  });

  it('SC7: the shipping-method chooser is the one strip that keeps the plain card look', () => {
    const src = require('node:fs').readFileSync(require('node:path').resolve(process.cwd(), 'src/components/orders/ShippingMethodStageCard.tsx'), 'utf8');
    expect(src).toMatch(/<StatusCards[\s\S]{0,80}layout="cards"/);
  });

  it('SC2: the first card, when it is "all" (value \'\' or \'all\'), is the summary card; nothing else is', () => {
    expect(cards(html([item('', 10), item('a', 4)]))[0]).toContain('data-summary="true"');
    expect(cards(html([item('all', 10), item('a', 4)]))[0]).toContain('data-summary="true"');
    expect(cards(html([item('a', 4), item('', 10)])).some((c) => c.includes('data-summary'))).toBe(false);
    expect(cards(html([item('', 10), item('a', 4)]))[1]).not.toContain('data-summary');
  });

  it('SC3: each card tells the CSS how long its number is (it sizes the number from the card width)', () => {
    const out = cards(html([item('', 12480), item('a', 7), item('b', 154300)]));
    expect(out[0]).toContain('--n:6');
    expect(out[1]).toContain('--n:1');
    expect(out[2]).toContain('--n:7');
  });

  it('SC4: up to 999,999 the exact number; from a million short (2.5M) with the exact number for readers and on hover', () => {
    expect(html([item('a', 999999)])).toContain('ed-statcard-count">999,999<');
    const big = html([item('a', 2450000)]);
    expect(big).toContain('<span aria-hidden="true">2.5M</span><span class="sr-only-ed">2,450,000</span>');
    expect(cards(big)[0]).toContain('title="2,450,000"');
    expect(cards(big)[0]).toContain('--n:4');
  });

  it('SC5: a zero is marked so it steps back; an unknown count still shows a dash', () => {
    expect(cards(html([item('a', 0), item('b', 3)]))[0]).toContain('data-zero="true"');
    expect(cards(html([item('a', 0), item('b', 3)]))[1]).not.toContain('data-zero');
    expect(html([item('a', null)])).toContain('ed-statcard-count">—<');
  });

  it('SC6: the card markup the client portal relies on is unchanged (class, count span, pressed card)', () => {
    const out = html([item('', 62), item('processing', 1)], 'processing');
    expect((out.match(/class="ed-statcard"/g) ?? []).length).toBe(2);
    expect(out).toMatch(/ed-statcard-count">62</);
    expect(out).toMatch(/aria-pressed="true"[^>]*>[\s\S]*?ed-statcard-count">1</);
  });
});
