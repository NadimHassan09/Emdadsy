import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Answer = Record<string, unknown>;
const answers = vi.hoisted(() => ({ live: {} as Record<string, unknown>, saved: {} as Record<string, unknown>, savedEnabled: null as unknown }));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (o: { queryKey: unknown[]; enabled?: boolean }) => {
    const isSaved = o.queryKey[2] === 'saved';
    if (isSaved) answers.savedEnabled = o.enabled;
    return { data: undefined, isLoading: false, isError: false, isFetching: false, refetch: vi.fn(), ...(isSaved ? answers.saved : answers.live) };
  },
}));

import { ClientShipmentMovementPanel } from '../components/ClientShipmentMovementPanel';

/** D-156: the saved steps are on screen at once; the live answer replaces them. */
const step = (label: string) => ({ timestamp: '2026-12-21T10:00:00Z', title: label, labelAr: label, labelEn: label, notes: null, source: 'carrier', color: 'blue' });
const LOADING = /جاري تحميل حركة الشحنة|Loading shipment movement/;
const EMPTY = /لا توجد بيانات لحركة الشحنة|No shipment movement data/;
const html = (live: Answer, saved: Answer) => {
  answers.live = live;
  answers.saved = saved;
  return renderToStaticMarkup(<ClientShipmentMovementPanel order={{ id: 'o-1' } as never} />);
};

describe('D-156 saved movement first', () => {
  beforeEach(() => {
    answers.savedEnabled = null;
  });

  it('live still loading: the saved steps show, no loading text', () => {
    const out = html({ isLoading: true, isFetching: true }, { data: { events: [step('SAVED STEP')] } });
    expect(out).toContain('SAVED STEP');
    expect(out).not.toMatch(LOADING);
    expect(answers.savedEnabled).toBe(true);
  });

  it('nothing saved: it waits for the live answer and never says "no data" too early', () => {
    const out = html({ isLoading: true }, { data: { events: [] } });
    expect(out).toMatch(LOADING);
    expect(out).not.toMatch(EMPTY);
  });

  it('the live answer replaces the saved one and stops the second request', () => {
    const out = html({ data: { events: [step('LIVE STEP')] } }, { data: { events: [step('SAVED STEP')] } });
    expect(out).toContain('LIVE STEP');
    expect(out).not.toContain('SAVED STEP');
    expect(answers.savedEnabled).toBe(false);
  });

  it('live fails: the saved steps stay on screen with the error', () => {
    const out = html({ isError: true }, { data: { events: [step('SAVED STEP')] } });
    expect(out).toContain('SAVED STEP');
    expect(out).toMatch(/تعذر جلب حركة الشحنة|Unable to fetch shipment movement/);
  });

  it('a live answer with no steps says so', () => {
    expect(html({ data: { events: [] } }, {})).toMatch(EMPTY);
  });
});
