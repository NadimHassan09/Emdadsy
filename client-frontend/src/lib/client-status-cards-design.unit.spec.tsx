import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ClientOmsOrdersStatusNav } from '../components/ClientOmsOrdersStatusNav';

/**
 * Owner 2026-12-13 (client request): the Online orders status cards look like the admin's OMS cards —
 * the shared design-system StatusCards (white card, icon in a tinted circle, big number, label, the
 * selected card outlined), same tone and icon per status. Design only: statuses and counts unchanged.
 */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');
const counts = { total: 62, byStatus: { waiting_for_confirmation: 9, processing: 1, delivered: 4, cancelled: 12 } };
const html = (status = '') =>
  renderToStaticMarkup(
    <ClientOmsOrdersStatusNav isArabic status={status} counts={counts} onStatusChange={() => undefined} />,
  );

/** tone + icon per status, as the admin strip (frontend/src/components/oms/OmsOrdersStatusNav.tsx). */
const ADMIN = [
  ['', 'neutral'],
  ['waiting_for_confirmation', 'warning'],
  ['confirmed_waiting_for_admin_approval', 'orange'],
  ['processing', 'blue'],
  ['ready_to_ship', 'teal'],
  ['shipped', 'info'],
  ['delivered', 'success'],
  ['return_pending_receipt', 'fuchsia'],
  ['returned', 'violet'],
  ['cancelled', 'danger'],
] as const;

describe('Client status cards use the admin design', () => {
  it('renders the shared StatusCards: 10 cards, each with an icon, count and label', () => {
    const out = html();
    expect(out).toContain('class="ed-statcards"');
    expect((out.match(/class="ed-statcard"/g) ?? []).length).toBe(10);
    expect((out.match(/class="ed-statcard-icon"/g) ?? []).length).toBe(10);
    expect(out).toMatch(/ed-statcard-count">62</);
    expect(out).toContain('جميع الحالات');
  });

  it('same tone order as the admin, card for card', () => {
    const tones = [...html().matchAll(/data-tone="([a-z]+)"/g)].map((m) => m[1]);
    expect(tones).toEqual(ADMIN.map(([, tone]) => tone));
    const admin = read('../../frontend/src/components/oms/OmsOrdersStatusNav.tsx');
    for (const [value, tone] of ADMIN) {
      expect(admin).toContain(`{ value: '${value}',`);
      expect(admin).toMatch(new RegExp(`value: '${value}',[^}]*tone: '${tone}'`));
    }
  });

  it('the selected card is the pressed one; unknown counts show a dash', () => {
    expect(html('processing')).toMatch(/aria-pressed="true"[^>]*>[\s\S]*?ed-statcard-count">1</);
    expect(html()).toMatch(/ed-statcard-count">—</);
  });

  it('the old pastel Tailwind cards are gone', () => {
    const src = read('components/ClientOmsOrdersStatusNav.tsx');
    expect(src).not.toMatch(/bg-amber-50|ring-offset-2|min-h-16/);
    expect(src).toMatch(/from '@ds5'/);
  });
});
