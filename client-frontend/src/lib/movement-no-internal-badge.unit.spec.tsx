/** Owner 2026-12-11: the client movement card shows no "Internal" (إجراء داخلي) badge on staff entries. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ClientShipmentMovementPanel } from '../components/ClientShipmentMovementPanel';
import type { ClientOmsOrderDetail, ClientOmsShippingMovementResult } from '../services/clientOmsOrdersService';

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

describe('Owner 2026-12-11 no "Internal" badge for clients', () => {
  it('a staff entry shows its label only', () => {
    const html = render({
      awb: null,
      providerName: null,
      providerCode: null,
      statusLabel: 'تعذّر التسليم، العميل أغلق هاتفه بعد التواصل',
      events: [
        {
          timestamp: '2026-12-11T10:00:00.000Z',
          title: 'تعذّر التسليم، العميل أغلق هاتفه بعد التواصل',
          labelKey: 'undeliverable_phone_closed',
          labelAr: 'تعذّر التسليم، العميل أغلق هاتفه بعد التواصل',
          labelEn: 'Delivery not possible, the customer switched off the phone after contact',
          color: 'info',
          source: 'emdad',
          notes: null,
        },
      ],
    } as unknown as ClientOmsShippingMovementResult);
    expect(html).toContain('Delivery not possible, the customer switched off the phone after contact');
    expect(html).not.toContain('إجراء داخلي');
    expect(html).not.toMatch(/>Internal</);
  });
});
