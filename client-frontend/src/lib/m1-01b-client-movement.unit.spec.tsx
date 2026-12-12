/**
 * M1-01b (D-127.5): the client movement panel shows the EMDAD label only (C1); the latest-movement
 * column and the old response shape keep working (C2).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ClientShipmentMovementPanel } from '../components/ClientShipmentMovementPanel';
import type {
  ClientOmsOrderDetail,
  ClientOmsShippingMovementResult,
} from '../services/clientOmsOrdersService';
import { clientMovementTitle, clientTimelineMovementText, isLabelOnlyMovement } from './client-movement-label';
import { clientVisibleMovementNotes } from './client-oms-failed-attempt';
import { latestMovementText } from './client-order-columns';

const read = (rel: string) => readFileSync(resolve(__dirname, '..', rel), 'utf8');
const order = { id: 'o-1' } as ClientOmsOrderDetail;

function render(data: ClientOmsShippingMovementResult): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['client-oms-shipping-movement', order.id], data);
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ClientShipmentMovementPanel order={order} />
    </QueryClientProvider>,
  );
}

/** What the API sends a client: labels only (nothing of the raw carrier text, comments, locations). */
const labelled: ClientOmsShippingMovementResult = {
  awb: null,
  providerName: null,
  providerCode: null,
  statusLabel: 'تم التواصل مع العميل ولم يتم الرد',
  events: [
    {
      timestamp: '2026-12-04T10:00:00.000Z',
      title: 'تم التواصل مع العميل ولم يتم الرد',
      labelKey: 'contacted_no_answer',
      labelAr: 'تم التواصل مع العميل ولم يتم الرد',
      labelEn: 'Contacted the customer, no answer',
      color: 'info',
      source: 'emdad',
      notes: null,
      location: null,
    },
    {
      timestamp: '2026-12-03T10:00:00.000Z',
      title: 'خرجت للتسليم مع المندوب',
      labelKey: 'babel_out_for_delivery',
      labelAr: 'خرجت للتسليم مع المندوب',
      labelEn: 'Out for delivery with the courier',
      color: 'info',
      source: 'carrier',
      notes: null,
      location: null,
    },
  ],
};

describe('M1-01b C1 the client movement panel shows the label only', () => {
  it('M1-01b C1 each entry shows its label in the portal language and nothing else', () => {
    const html = render(labelled);
    expect(html).toContain('Contacted the customer, no answer');
    expect(html).toContain('Out for delivery with the courier');
    expect(html.match(/data-testid="client-movement-label"/g)).toHaveLength(2);
    // The headline is the latest label in the portal language, not Arabic carrier wording.
    expect(html).toMatch(/text-sm font-medium[^>]*>Contacted the customer, no answer</);
  });

  it('M1-01b C1 even if a payload still carried raw text, a comment, a location or a carrier, none is rendered for a labelled entry', () => {
    const html = render({
      ...labelled,
      events: [
        {
          ...labelled.events[1],
          title: 'خرجت الشحنة للتسليم مع مندوب بابل',
          originalDescription: 'RAW CARRIER TEXT',
          notes: 'RAW CARRIER NOTE',
          location: 'فرع بابل - حمص',
          code: 'BABEL_EXPRESS_OutForDelivery',
        },
        { ...labelled.events[0], notes: 'STAFF-ONLY-COMMENT' },
      ],
    });
    for (const leaked of ['RAW CARRIER TEXT', 'RAW CARRIER NOTE', 'بابل', 'حمص', 'BABEL', 'STAFF-ONLY-COMMENT']) {
      expect(html).not.toContain(leaked);
    }
    expect(html).toContain('Out for delivery with the courier');
  });

  it('M1-01b C1 the language helpers pick the label and never invent text', () => {
    const e = labelled.events[0];
    expect(clientMovementTitle(e, true)).toBe('تم التواصل مع العميل ولم يتم الرد');
    expect(clientMovementTitle(e, false)).toBe('Contacted the customer, no answer');
    expect(clientMovementTitle({ title: 'Old title' }, false)).toBe('Old title');
    expect(isLabelOnlyMovement(e)).toBe(true);
    expect(isLabelOnlyMovement({ title: 'x' })).toBe(false);
    expect(clientVisibleMovementNotes({ source: 'carrier', notes: 'raw', labelAr: 'x' })).toBeNull();
  });

  it('M1-01b C1 the timeline shows a staff entry by its label and a carrier event as a neutral update; no payload is read in the panel', () => {
    const entry = { eventType: 'order.movement_entry', payload: { labelKey: 'delivery_postponed', labelAr: 'تم الاتفاق مع العميل على تأجيل التسليم', labelEn: 'Delivery postponed by agreement with the customer' } };
    expect(clientTimelineMovementText(entry, false)).toBe('Delivery postponed by agreement with the customer');
    expect(clientTimelineMovementText(entry, true)).toBe('تم الاتفاق مع العميل على تأجيل التسليم');
    expect(clientTimelineMovementText({ eventType: 'carrier.tracking.in_transit', payload: null }, false)).toBe('Shipment update');
    expect(clientTimelineMovementText({ eventType: 'oms.created' }, false)).toBeNull();
    const panel = read('components/ClientOrderTrackingPanel.tsx');
    // Owner 2026-12-12: the client order page has no Timeline section any more.
    expect(panel).not.toMatch(/order\.timeline\.map|label\('Timeline'\)/);
    expect(panel).not.toMatch(/ev\.payload|payload\./);
    expect(read('components/ClientShipmentMovementPanel.tsx')).not.toMatch(/originalDescription|event\.code|providerName/);
  });
});

describe('M1-01b C2 the latest movement and the response shape keep working', () => {
  it('M1-01b C2 the latest-movement column text is unchanged for carrier codes, texts and the order-status fallback', () => {
    expect(latestMovementText({ source: 'carrier', text: 'خرج للتسليم', code: 'out_for_delivery', at: null }, true)).toBe('خرج للتسليم');
    expect(latestMovementText({ source: 'carrier', text: null, code: 'delivered', at: null }, false)).toBe('Delivered');
    expect(latestMovementText({ source: 'carrier', text: null, code: null, at: null }, false)).toBe('Shipping update');
    expect(latestMovementText({ source: 'status', status: 'out_for_delivery', at: null }, false)).toBeTruthy();
    expect(latestMovementText(null, false)).toBe('—');
  });

  it('M1-01b C2 an old-shape response (title and notes only, no labels) still renders in the panel', () => {
    const html = render({
      awb: null,
      statusLabel: 'Out for delivery',
      events: [{ timestamp: '2026-12-03T10:00:00.000Z', title: 'Out for delivery', notes: 'Driver on the way', source: 'carrier' }],
    });
    expect(html).toContain('Out for delivery');
    expect(html).toContain('Driver on the way');
  });
});
