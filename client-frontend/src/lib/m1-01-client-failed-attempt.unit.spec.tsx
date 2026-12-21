/** M1-01 (D-127), client portal: Out for delivery sub-filter, no Failed delivery status, no staff comment. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ClientOmsOrdersStatusNav } from '../components/ClientOmsOrdersStatusNav';
import { fetchClientOmsOrders } from '../services/clientOmsOrdersService';
import { apiClient } from '../services/apiClient';
import {
  CLIENT_OMS_COMMERCIAL_FILTER_OPTIONS,
  clientOmsCommercialStatusBadgeKey,
  clientOmsCommercialStatusLabel,
  mapClientOmsCommercialDisplayStatus,
} from './client-oms-commercial-status';
import { clientVisibleMovementNotes, resolveOutForDeliveryFilter } from './client-oms-failed-attempt';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

afterEach(() => vi.restoreAllMocks());

describe('M1-01 C1 client commercial status', () => {
  it('M1-01 legacy shipped / failed_delivery show as Out for delivery; no Failed delivery anywhere', () => {
    for (const status of ['shipped', 'failed_delivery', 'out_for_delivery']) {
      expect(clientOmsCommercialStatusLabel(status)).toBe('Out for Delivery');
      expect(clientOmsCommercialStatusLabel(status, true)).toBe('خارج للتسليم');
      expect(clientOmsCommercialStatusBadgeKey(status)).toBe('out for delivery');
      expect(mapClientOmsCommercialDisplayStatus(status)).toBe('shipped');
    }
    const labels = CLIENT_OMS_COMMERCIAL_FILTER_OPTIONS.map((o) => `${o.value} ${o.label}`).join('|');
    expect(labels).not.toMatch(/failed|field delivery/i);
  });
});

describe('M1-01 C2 client status nav sub-filter', () => {
  const counts = { total: 30, byStatus: { shipped: 9, out_for_delivery_failed_attempt: 4 } };
  const html = (over: Partial<Parameters<typeof ClientOmsOrdersStatusNav>[0]> = {}) =>
    renderToStaticMarkup(
      <ClientOmsOrdersStatusNav isArabic={false} status="shipped" counts={counts} onStatusChange={() => undefined} {...over} />,
    );

  it('M1-01 no Failed delivery card; the sub-filters show only under Out for delivery', () => {
    expect(html({ status: '' })).not.toMatch(/failed delivery|field delivery/i);
    expect(html({ status: '' })).not.toContain('With a failed attempt');
    expect(html()).toContain('All out for delivery');
    expect(html()).toContain('With a failed attempt');
  });

  it('M1-01 the count comes from out_for_delivery_failed_attempt; the selected chip is pressed', () => {
    const off = html();
    expect(off).toMatch(/With a failed attempt<span[^>]*>4<\/span>/);
    expect(off).toMatch(/All out for delivery<span[^>]*>9<\/span>/);
    const on = html({ failedAttempt: true });
    expect(on).toMatch(/aria-pressed="true"[^>]*>(?:(?!<\/button>).)*With a failed attempt/);
  });

  it('P-012 the failed-attempt pill is the admin\'s own: a red icon and the danger tone; the other pill has neither', () => {
    const pill = (markup: string, name: string) => markup.match(/<button(?:(?!<\/button>).)*<\/button>/g)!.find((b) => b.includes(name))!;
    for (const markup of [html(), html({ failedAttempt: true })]) {
      expect(pill(markup, 'With a failed attempt')).toMatch(/class="ed-tab" data-tone="danger"/);
      expect(pill(markup, 'With a failed attempt')).toContain('<svg');
      expect(pill(markup, 'All out for delivery')).not.toMatch(/data-tone|<svg/);
    }
  });

  it('M1-01 Arabic labels', () => {
    const ar = html({ isArabic: true });
    expect(ar).toContain('مع محاولة فاشلة');
    expect(ar).toContain('الكل قيد التوصيل');
  });

  it('M1-01 selecting it makes the service ask for failedAttempt=true; All or another status drops it', async () => {
    expect(resolveOutForDeliveryFilter('shipped', true)).toEqual({ status: 'shipped', failedAttempt: true });
    expect(resolveOutForDeliveryFilter('shipped', false)).toEqual({ status: 'shipped', failedAttempt: undefined });
    expect(resolveOutForDeliveryFilter('delivered', true).failedAttempt).toBeUndefined();
    expect(resolveOutForDeliveryFilter('failed_delivery', false)).toEqual({ status: 'shipped', failedAttempt: true });

    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { items: [] } } as never);
    const { status, failedAttempt } = resolveOutForDeliveryFilter('shipped', true);
    await fetchClientOmsOrders({ status: status as 'shipped', failedAttempt });
    expect(get).toHaveBeenCalledWith('/oms/orders', { params: { status: 'shipped', failedAttempt: true } });

    // The page wires the chips to the filter state and keeps the count params free of it.
    const page = read('pages/EcommerceOrdersPage.tsx');
    expect(page).toContain('onFailedAttemptChange={(failedAttempt) => applyPatch({ failedAttempt })}');
    expect(page).toContain('failedAttempt: _failed');
  });
});

describe('M1-01 C4 the client never shows the failed-attempt comment', () => {
  it('M1-01 notes of a staff movement entry are never shown; carrier notes still are', () => {
    expect(clientVisibleMovementNotes({ source: 'emdad', notes: 'customer shouted at the driver' })).toBeNull();
    expect(clientVisibleMovementNotes({ source: 'carrier', notes: 'Recipient not available' })).toBe('Recipient not available');
    expect(clientVisibleMovementNotes({ notes: null })).toBeNull();
  });

  it('M1-01 the movement panel uses the filter; the order timeline shows the label only, never the payload', () => {
    expect(read('components/ClientShipmentMovementPanel.tsx')).toContain('clientVisibleMovementNotes(event)');
    expect(read('components/ClientShipmentMovementPanel.tsx')).not.toMatch(/\{event\.notes\}/);
    const timeline = read('components/ClientOrderTrackingPanel.tsx');
    // Owner 2026-12-12: the client order page has no Timeline section any more.
    expect(timeline).not.toMatch(/order\.timeline\.map|label\('Timeline'\)/);
    expect(timeline).not.toMatch(/ev\.payload|payload\./);
  });
});
