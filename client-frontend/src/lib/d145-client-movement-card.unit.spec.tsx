/**
 * D-145 (owner 2026-12-18): the client movement section is the admin design (shared card): date and
 * time on every step, one "Latest" badge, the delivery city named in the text ("reached the delivery
 * city: Aleppo"), and a comment staff shared. No carrier name, staff name or admin-only chip.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ClientShipmentMovementPanel } from '../components/ClientShipmentMovementPanel';
import type { ClientOmsOrderDetail, ClientOmsShippingMovementResult } from '../services/clientOmsOrdersService';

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

const data: ClientOmsShippingMovementResult = {
  awb: null,
  providerName: null,
  providerCode: null,
  events: [
    {
      timestamp: '2026-12-18T10:45:00.000Z',
      title: 'وصلت إلى مدينة التسليم',
      labelAr: 'وصلت إلى مدينة التسليم',
      labelEn: 'Arrived at the delivery city',
      styleKey: 'arrived_delivery_city',
      deliveryCity: 'حلب',
      comment: 'التسليم غدا صباحا',
      color: 'info',
      source: 'emdad',
      notes: null,
      location: null,
    },
    {
      timestamp: '2026-12-18T10:40:00.000Z',
      title: 'الشحنة في طريقها إلى مدينة التسليم',
      labelAr: 'الشحنة في طريقها إلى مدينة التسليم',
      labelEn: 'The shipment is on its way to the delivery city',
      styleKey: 'in_transit',
      color: 'info',
      source: 'carrier',
      notes: null,
      location: null,
    },
  ],
};

describe('D-145 client movement section', () => {
  it('D-145 every step has its date and time; one "Latest" badge on the newest step', () => {
    const html = render(data);
    expect(html.match(/data-testid="client-movement-entry"/g)).toHaveLength(2);
    expect(html.match(/data-testid="client-movement-date"/g)).toHaveLength(2);
    expect(html.match(/data-testid="client-movement-time"/g)).toHaveLength(2);
    expect(html.match(/data-testid="client-movement-latest"/g)).toHaveLength(1);
    expect(html.indexOf('client-movement-latest')).toBeLessThan(html.indexOf('The shipment is on its way'));
    // 2026-12-18 10:45 UTC, en-GB date.
    expect(html).toContain('18/12/2026');
  });

  it('D-145 a replaced or cancelled shipment has no "Latest" card (same as the admin)', () => {
    const html = render({ ...data, shipmentState: 'superseded' });
    expect(html.match(/data-testid="client-movement-entry"/g)).toHaveLength(2);
    expect(html).not.toContain('client-movement-latest');
  });

  it('D-145 the delivery city is named in the text and on the location line', () => {
    const html = render(data);
    expect(html).toContain('Arrived at the delivery city: حلب');
    expect(html).toMatch(/data-testid="client-movement-location"[\s\S]*حلب/);
  });

  it('D-145 a comment staff shared is shown; nothing admin-only is', () => {
    const html = render(data);
    expect(html).toContain('التسليم غدا صباحا');
    for (const adminOnly of ['Staff only', 'Catch-up sync', 'Not applied', 'Out of order', 'By ', 'Carrier', 'movement-remove']) {
      expect(html, adminOnly).not.toContain(adminOnly);
    }
  });

  it('D-145 the client section renders the shared admin card', () => {
    const src = read('components/ClientShipmentMovementPanel.tsx');
    expect(src).toContain("from '../../../shared/design-system-next/lib/movement-card'");
    expect(src).toContain('<MovementCard');
    expect(src).toContain('testIdPrefix="client-movement"');
  });
});
