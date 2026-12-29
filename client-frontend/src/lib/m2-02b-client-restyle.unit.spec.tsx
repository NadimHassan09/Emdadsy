/**
 * M2-02 PR 2b: the remaining client pages are restyled to the reference list page and the shared @ds
 * components. Restyle only: every value, field, rule and payload stays as it was.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ClientOrderTrackingPanel } from '../components/ClientOrderTrackingPanel';
import { ClientShipmentMovementPanel } from '../components/ClientShipmentMovementPanel';
import { CreateEcommerceOrderPage } from '../pages/CreateEcommerceOrderPage';
import { EcommerceOrderDetailPage } from '../pages/EcommerceOrderDetailPage';
import { ClientSettlementDetailPage, ClientSettlementPrintPage, ClientSettlementsPage } from '../pages/SettlementsPages';
import type { ClientOmsOrderDetail } from '../services/clientOmsOrdersService';
import type { ClientSettlement, ClientSettlementDetail } from '../services/clientSettlementsService';
import { canClientEditOrder } from './client-order-edit';

// The map needs a real browser (Leaflet touches window on import); it is not part of this restyle.
vi.mock('../components/DeliveryLocationMap', () => ({ DeliveryLocationMap: () => <div data-testid="map-stub" /> }));

const read = (rel: string) => readFileSync(resolve(__dirname, '..', rel), 'utf8');

function arabic() {
  vi.stubGlobal('document', { documentElement: { dir: 'rtl' } });
}
afterEach(() => vi.unstubAllGlobals());

function page(ui: React.ReactElement, path: string, route: string, seed: Array<[unknown[], unknown]>): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  for (const [key, data] of seed) qc.setQueryData(key, data);
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** The visible text of some markup, one entry per text node. */
const texts = (html: string) =>
  html
    .replace(/<[^>]+>/g, '|')
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);

// ---------------------------------------------------------------------------------------------
// V1: settlements
// ---------------------------------------------------------------------------------------------
/** D-180: the server sends the amounts per currency too; dollars alone are one part with the same amounts. */
const dollarPart = (s: Omit<ClientSettlement, 'parts'>) => ({
  currency: 'USD' as const,
  codTotal: s.codTotal!,
  chargesTotal: s.chargesTotal!,
  adjustmentsTotal: s.adjustmentsTotal!,
  net: s.net!,
  whoOwes: s.whoOwes!,
  paid: s.status === 'settled',
  paymentReference: s.paymentReference,
});
const settlement = (over: Partial<ClientSettlement>): ClientSettlement => {
  const s = { ...plainSettlement, ...over };
  return { ...s, parts: [dollarPart(s)] };
};
const plainSettlement: Omit<ClientSettlement, 'parts'> = {
  id: 's-1',
  number: 'STL-2026-0001',
  status: 'issued',
  periodFrom: '2026-11-01T00:00:00.000Z',
  periodTo: '2026-11-30T00:00:00.000Z',
  issuedAt: null,
  settledAt: null,
  cancelledAt: null,
  cancelReason: null,
  paymentReference: 'PAY-77',
  codTotal: '1250.50',
  chargesTotal: '37.25',
  adjustmentsTotal: '-4.00',
  net: '1209.25',
  whoOwes: 'emdad_owes_client',
};

const statement: ClientSettlementDetail['parts'][number]['statement'] = {
  audience: 'client',
  summary: { codCollected: '1250.50', charges: '37.25', adjustments: '-4.00', net: '1209.25', whoOwes: 'emdad_owes_client' },
  overview: { lineCount: 2, byTable: [{ key: 'oms', count: 2, net: '1213.25' }], net: '1209.25' },
  cod: { rows: [{ id: 'a', description: 'Order 1', codAmount: '1250.50', codFee: '12.00' }], total: '1250.50', codFeeTotal: '12.00' },
  fees: { fulfillment: '10.00', shipping: '15.25', codFee: '12.00', subscription: '0.00', total: '37.25' },
  tables: [],
  reconciles: true,
};
const detail = (over: Partial<ClientSettlementDetail> = {}): ClientSettlementDetail => {
  const s = { ...plainSettlement, events: [], statement, ...over };
  return { ...s, parts: [{ ...dollarPart(s), statement }] };
};

describe('M2-02b V1 settlements keep every number and sign', () => {
  const list = [
    settlement({}),
    settlement({ id: 's-2', number: 'STL-2026-0002', status: 'settled', codTotal: '100.00', chargesTotal: '130.00', net: '-30.00', whoOwes: 'client_owes_emdad' }),
  ];

  it('M2-02b V1 the list shows each settlement number, status, period, COD, charges and net exactly', () => {
    const html = page(<ClientSettlementsPage />, '/settlements', '/settlements', [[['client-settlements'], list]]);
    const t = texts(html);
    for (const v of ['STL-2026-0001', 'Issued', '2026-11-01 → 2026-11-30', '1250.50', '37.25', '1209.25', 'STL-2026-0002', 'Settled', '100.00', '130.00', '-30.00']) {
      expect(t, v).toContain(v);
    }
    expect(html.match(/data-testid="client-settlement-link"/g)).toHaveLength(2);
    expect(html).toContain('href="/settlements/s-1"');
    expect(html).toMatch(/data-testid="client-settlement-row-net"[^>]*>1209\.25</);
    expect(html).toMatch(/data-testid="client-settlement-row-net"[^>]*>-30\.00</);
    expect(html).toContain('data-testid="client-settlements-table"');
    expect(t).toContain('Net (+ Emdad owes you)');
    expect(t).toContain('+ means Emdad owes you; − means you owe Emdad.'.replace(/^/, 'Each settlement is your COD collected less Emdad charges. '));
  });

  it('M2-02b V1 the empty list keeps its test id and text', () => {
    const html = page(<ClientSettlementsPage />, '/settlements', '/settlements', [[['client-settlements'], []]]);
    expect(html).toMatch(/data-testid="client-settlements-empty"[\s\S]*No settlements yet\./);
  });

  it('M2-02b V1 the Arabic list keeps the same numbers', () => {
    arabic();
    const html = page(<ClientSettlementsPage />, '/settlements', '/settlements', [[['client-settlements'], list]]);
    const t = texts(html);
    for (const v of ['1250.50', '37.25', '1209.25', '-30.00', 'صادرة', 'مسددة', 'التسويات']) expect(t, v).toContain(v);
  });

  it('M2-02b V1 the detail shows status, period, reference, result, statement numbers and the actions', () => {
    const html = page(<ClientSettlementDetailPage />, '/settlements/s-1', '/settlements/:id', [[['client-settlements', 's-1'], detail()]]);
    const t = texts(html);
    for (const v of ['Settlement', 'STL-2026-0001', 'Issued', '2026-11-01 → 2026-11-30', 'PAY-77', 'Emdad owes you $1209.25', 'All settlements', 'Export Excel', 'Printable view']) {
      expect(t.join(' '), v).toContain(v);
    }
    expect(html).toMatch(/data-testid="client-settlement-owes"[^>]*>Emdad owes you \$1209\.25</);
    expect(html).toMatch(/data-testid="client-settlement-status"[^>]*>(<[^>]+>)*Issued</);
    expect(html).toMatch(/data-testid="client-statement-overview-net"[^>]*>1209\.25</);
    expect(html).toContain('data-testid="client-settlement-export"');
    expect(html).toContain('data-testid="client-settlement-print-link"');
    expect(html).toContain('href="/settlements/s-1/print"');
  });

  it('P-007 the printable view is the PDF of the server, not the statement printed by the browser', () => {
    const html = page(<ClientSettlementPrintPage />, '/settlements/s-1/print', '/settlements/:id/print', []);
    expect(html).toContain('Preparing the PDF');
    expect(html).toContain('href="/settlements/s-1"');
    expect(html).not.toContain('client-statement-');
  });

  it('M2-02b V1 a cancelled settlement still shows its reason', () => {
    const html = page(<ClientSettlementDetailPage />, '/settlements/s-1', '/settlements/:id', [
      [['client-settlements', 's-1'], detail({ status: 'cancelled', cancelReason: 'Wrong period' })],
    ]);
    expect(texts(html).join(' ')).toContain('Cancelled: Wrong period');
  });
});

// ---------------------------------------------------------------------------------------------
// V2: order detail
// ---------------------------------------------------------------------------------------------
const order = (over: Partial<ClientOmsOrderDetail> = {}): ClientOmsOrderDetail =>
  ({
    id: 'o-1',
    orderNumber: 'OMS-2026-04001',
    status: 'waiting_for_confirmation',
    destinationAddress: 'Fallback address',
    recipientName: 'Sara Ahmad',
    recipientPhone: '+963944000111',
    city: 'Damascus',
    district: 'Mezzeh',
    addressLine1: 'Mezzeh 86, Building 4',
    paymentMethod: 'COD',
    subtotal: '150.00',
    shippingFee: '10.00',
    currency: 'USD',
    codStatus: 'pending',
    notes: 'Call before arriving',
    requiredShipDate: '2026-12-10T00:00:00.000Z',
    createdAt: '2026-12-01T09:30:00.000Z',
    warehouseStatus: 'Awaiting pick',
    lines: [
      { id: 'l1', lineNumber: 1, requestedQuantity: '2', unitPrice: '50.00', lineTotal: '100.00', product: { id: 'p1', sku: 'SKU-A', name: 'Blue Shirt' } },
      { id: 'l2', lineNumber: 2, requestedQuantity: '1', unitPrice: '50.00', lineTotal: '50.00', product: { id: 'p2', sku: 'SKU-B', name: 'Red Cap' } },
    ],
    timeline: [],
    ...over,
  }) as unknown as ClientOmsOrderDetail;

function detailPage(o: ClientOmsOrderDetail): string {
  return page(<EcommerceOrderDetailPage />, `/ecommerce-orders/${o.id}`, '/ecommerce-orders/:id', [
    [['client', 'ecommerce-orders', o.id], o],
    [['client', 'ecommerce-orders', o.id, 'timeline'], []],
  ]);
}

describe('M2-02b V2 the order detail keeps every value', () => {
  it('M2-02b V2 order number, status, recipient, address, lines, COD, dates and notes are all shown', () => {
    const t = texts(detailPage(order())).join(' | ');
    for (const v of [
      'OMS-2026-04001',
      'Waiting for confirmation',
      'Sara Ahmad',
      '+963944000111',
      'Mezzeh 86, Building 4',
      'Damascus',
      'Mezzeh',
      'SKU-A',
      'Blue Shirt',
      'SKU-B',
      'Red Cap',
      '100.00',
      '50.00',
      'Call before arriving',
      'Awaiting pick',
      'COD',
      '10.00 USD',
      '150.00 USD',
      'pending',
      'Back to online orders',
      '2 items',
    ]) {
      expect(t, v).toContain(v);
    }
    expect(t).toContain(new Date('2026-12-10T00:00:00.000Z').toLocaleDateString());
    expect(t).toContain(new Date('2026-12-01T09:30:00.000Z').toLocaleString());
    // The quantities: first line 2, second line 1, in the line-items table.
    expect(detailPage(order())).toMatch(/SKU-A[\s\S]*?>2<[\s\S]*?>50\.00<[\s\S]*?>100\.00</);
  });

  it('M2-02b V2 the address falls back to the stored destination when there is no address line', () => {
    const t = texts(detailPage(order({ addressLine1: null }))).join(' | ');
    expect(t).toContain('Fallback address');
  });

  it('M2-02b V2 a missing notes block, price block or city is simply not shown', () => {
    const html = detailPage(order({ notes: null, paymentMethod: null, subtotal: null, shippingFee: null, city: null, district: null }));
    const t = texts(html);
    expect(t).not.toContain('Notes');
    expect(t).not.toContain('Pricing & COD');
    expect(t).not.toContain('City');
    expect(t).not.toContain('District');
  });

  it('M2-02b V2 the Edit action appears exactly when the client-order-edit rule allows it', () => {
    const statuses = [
      'draft',
      'waiting_for_confirmation',
      'confirmed_waiting_for_admin_approval',
      'pending_approval',
      'processing',
      'ready_to_ship',
      'shipped',
      'out_for_delivery',
      'delivered',
      'cancelled',
      'rejected',
      'returned',
    ];
    for (const status of statuses) {
      const html = detailPage(order({ status: status as ClientOmsOrderDetail['status'] }));
      const has = html.includes('data-testid="client-edit-order"');
      expect(has, status).toBe(canClientEditOrder(status));
      if (has) expect(html).toContain('href="/ecommerce-orders/o-1/edit"');
    }
  });

  it('M2-02b V2 confirm and cancel actions follow the same stages as before', () => {
    const waiting = detailPage(order());
    expect(waiting).toContain('data-testid="client-cancel-order"');
    expect(texts(waiting)).toContain('Confirm order');
    const approved = detailPage(order({ status: 'processing' as ClientOmsOrderDetail['status'] }));
    expect(approved).not.toContain('data-testid="client-cancel-order"');
    expect(texts(approved)).not.toContain('Confirm order');
    const undo = detailPage(order({ status: 'cancelled' as ClientOmsOrderDetail['status'], canRevertCancel: true }));
    expect(texts(undo)).toContain('Undo Cancel');
  });

  it('M2-02b V2 the flags, the rejection reason and the Arabic labels are still shown', () => {
    const t = texts(detailPage(order({ needsInformation: true, partiallyDelivered: true, rejectionReason: 'Out of stock' }))).join(' | ');
    expect(t).toContain('Incomplete Order');
    expect(t).toContain('Partially delivered');
    expect(t).toContain('Rejected: Out of stock');
    arabic();
    const ar = texts(detailPage(order())).join(' | ');
    for (const v of ['المستلم والشحن', 'بنود الطلب', 'ملاحظات', 'تفاصيل الطلب', 'التسعير والتحصيل', 'تعديل الطلب', 'تأكيد الطلب', 'إلغاء الطلب', 'العودة إلى الطلبات الإلكترونية', 'Sara Ahmad']) {
      expect(ar, v).toContain(v);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// V3: create / edit
// ---------------------------------------------------------------------------------------------
/** The submit handler (validation and payload), whitespace-normalised, as it was before the restyle. */
function submitSource(): string {
  const src = read('pages/CreateEcommerceOrderPage.tsx');
  const from = src.indexOf('const submit = (e: FormEvent) => {');
  const to = src.indexOf('const loading = createMut.isPending');
  expect(from).toBeGreaterThan(0);
  expect(to).toBeGreaterThan(from);
  return src.slice(from, to).replace(/\s+/g, ' ').trim();
}

function createPage(path: string, route: string, seed: Array<[unknown[], unknown]> = []): string {
  return page(<CreateEcommerceOrderPage />, path, route, [
    [['client', 'billing', 'access'], { operationalAllowed: true, accountStatus: 'active', daysRemaining: null }],
    ...seed,
  ]);
}

describe('M2-02b V3 the create and edit form keeps its fields, rules and payload', () => {
  it('M2-02b V3 the new-order form has every field, and the same ones are required', () => {
    const html = createPage('/ecommerce-orders/new', '/ecommerce-orders/new');
    const t = texts(html);
    for (const v of [
      'New online order',
      'Create an order from your store channel',
      'Back to online orders',
      'Shipping information',
      'Recipient name',
      'Recipient phone',
      'Governorate',
      'City/Region',
      'Town/Neighborhood',
      'Street / Detailed Address (optional)',
      'Order details',
      'Required ship date',
      'Payment method',
      'Notes',
      'Products',
      'Product',
      'Qty',
      'Price',
      'Remove',
      '+ Add line',
      'Cancel',
      'Submit for approval',
    ]) {
      expect(t, v).toContain(v);
    }
    expect(html).toContain('id="create-client-oms"');
    expect(html).toContain('form="create-client-oms"');
    // Required: the date, the payment method, and on the first line the product, qty and price.
    expect(html.match(/required=""/g)?.length).toBe(REQUIRED_FIELD_COUNT);
    // Payment options are unchanged.
    for (const v of ['COD', 'Prepaid', 'Credit']) expect(t).toContain(v);
    expect(html).toContain('value="COD"');
    expect(html).toContain('value="PREPAID"');
    expect(html).toContain('value="CREDIT"');
  });

  it('M2-02b V3 the edit form says Edit, offers Save changes and only for an order the rules allow', () => {
    const base = {
      ...order({ status: 'waiting_for_confirmation' }),
    };
    const html = createPage('/ecommerce-orders/o-1/edit', '/ecommerce-orders/:id/edit', [[['client', 'ecommerce-orders', 'o-1'], base]]);
    const t = texts(html);
    expect(t).toContain('Edit online order');
    expect(t).toContain('Change what you need until the warehouse approves the order');
    expect(t).toContain('Save changes');
    expect(html).not.toContain('data-testid="edit-not-allowed"');
    expect(html).not.toContain('data-testid="edit-keeps-status"');

    const keeps = createPage('/ecommerce-orders/o-1/edit', '/ecommerce-orders/:id/edit', [
      [['client', 'ecommerce-orders', 'o-1'], order({ status: 'confirmed_waiting_for_admin_approval' as ClientOmsOrderDetail['status'] })],
    ]);
    expect(keeps).toContain('data-testid="edit-keeps-status"');

    const approved = createPage('/ecommerce-orders/o-1/edit', '/ecommerce-orders/:id/edit', [
      [['client', 'ecommerce-orders', 'o-1'], order({ status: 'processing' as ClientOmsOrderDetail['status'] })],
    ]);
    expect(approved).toContain('data-testid="edit-not-allowed"');
    expect(approved).toContain('disabled=""');
  });

  it('M2-02b V3 a blocked account sees the reason and a disabled form', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    qc.setQueryData(['client', 'billing', 'access'], { operationalAllowed: false, accountStatus: 'suspended', daysRemaining: null });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/ecommerce-orders/new']}>
          <Routes>
            <Route path="/ecommerce-orders/new" element={<CreateEcommerceOrderPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*form="create-client-oms"|<button[^>]*form="create-client-oms"[^>]*disabled=""/);
  });

  it('M2-02b V3 the submit handler sends the same create and edit payload as before the restyle', () => {
    const body = submitSource();
    // The payload keys, in order, for create and for edit.
    expect(body).toContain(
      'createMut.mutate({ requiredShipDate: shipDate, recipientName: recipientName.trim() || undefined, recipientPhone: recipientPhone.e164 || undefined, shippingPhoneCountry: recipientPhone.countryIso || undefined, city: city.trim() || undefined, district: district.trim() || undefined, addressLine1: addressLine1.trim() || undefined, addressLine2: streetForCreate(addressLine2), shippingReceiverLat: deliveryLat.trim() ? Number(deliveryLat) : undefined, shippingReceiverLng: deliveryLng.trim() ? Number(deliveryLng) : undefined, notes: notes.trim() || undefined, paymentMethod: paymentMethod as CreateClientOmsOrderInput[\'paymentMethod\'], currency, lines: payloadLines, });', // D-162: with the currency
    );
    expect(body).toContain(
      'updateMut.mutate({ requiredShipDate: shipDate, recipientName: recipientName.trim() || undefined, recipientPhone: recipientPhone.e164 || undefined, city: city.trim() || undefined, district: district.trim() || undefined, addressLine1: addressLine1.trim() || undefined, // M2-08: an emptied street is sent as null so it is really cleared. addressLine2: streetForUpdate(addressLine2), notes: notes.trim() || undefined, paymentMethod: paymentMethod as CreateClientOmsOrderInput[\'paymentMethod\'], lines: payloadLines, });',
    );
  });
});

const REQUIRED_FIELD_COUNT = 10;

// ---------------------------------------------------------------------------------------------
// V4: movement and tracking panels show labels only
// ---------------------------------------------------------------------------------------------
const RAW = ['RAW CARRIER TEXT', 'RAW CARRIER NOTE', 'STAFF-ONLY-COMMENT', 'BABEL', 'بابل', 'حمص', 'Babel Express', 'ACME-CARRIER'];

function movementHtml(): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['client-oms-shipping-movement', 'o-1'], {
    awb: 'AWB-SECRET',
    providerName: 'Babel Express',
    providerCode: 'BABEL',
    statusLabel: 'raw status',
    events: [
      {
        timestamp: '2026-12-03T10:00:00.000Z',
        title: 'خرجت الشحنة للتسليم مع مندوب بابل',
        labelKey: 'babel_out_for_delivery',
        labelAr: 'خرجت للتسليم مع المندوب',
        labelEn: 'Out for delivery with the courier',
        color: 'info',
        source: 'carrier',
        originalDescription: 'RAW CARRIER TEXT',
        notes: 'RAW CARRIER NOTE',
        location: 'فرع بابل - حمص',
        code: 'BABEL_EXPRESS_OutForDelivery',
      },
      {
        timestamp: '2026-12-04T10:00:00.000Z',
        title: 'x',
        labelKey: 'contacted_no_answer',
        labelAr: 'تم التواصل مع العميل ولم يتم الرد',
        labelEn: 'Contacted the customer, no answer',
        color: 'warning',
        source: 'emdad',
        notes: 'STAFF-ONLY-COMMENT',
        location: null,
      },
    ],
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ClientShipmentMovementPanel order={{ id: 'o-1' } as ClientOmsOrderDetail} />
    </QueryClientProvider>,
  );
}

function trackingHtml(): string {
  return renderToStaticMarkup(
    <ClientOrderTrackingPanel
      order={order({
        status: 'shipped' as ClientOmsOrderDetail['status'],
        carrier: 'ACME-CARRIER',
        trackingNumber: 'TRK-1',
        timeline: [
          { id: 'e1', eventType: 'order.failed_attempt', createdAt: '2026-12-04T10:00:00.000Z', payload: { comment: 'STAFF-ONLY-COMMENT' } },
          { id: 'e2', eventType: 'carrier.tracking.in_transit', createdAt: '2026-12-03T10:00:00.000Z', payload: { text: 'RAW CARRIER TEXT', provider: 'Babel Express' } },
          {
            id: 'e3',
            eventType: 'order.movement_entry',
            createdAt: '2026-12-02T10:00:00.000Z',
            payload: { labelKey: 'delivery_postponed', labelAr: 'تم الاتفاق مع العميل على تأجيل التسليم', labelEn: 'Delivery postponed by agreement with the customer', comment: 'STAFF-ONLY-COMMENT' },
          },
        ],
      })}
    />,
  );
}

describe('M2-02b V4 the movement and tracking panels show the label only, in both languages', () => {
  it('M2-02b V4 English: labels shown, no carrier name or code, raw text, location or staff comment', () => {
    const html = movementHtml() + trackingHtml();
    expect(html).toContain('Out for delivery with the courier');
    expect(html).toContain('Contacted the customer, no answer');
    // Owner 2026-12-12: the tracking panel has no Timeline, so no timeline line is shown at all.
    const tracking = trackingHtml();
    for (const gone of ['Timeline', 'Delivery postponed by agreement with the customer', 'Failed attempt', 'Shipment update', 'STAFF-ONLY-COMMENT']) {
      expect(tracking, gone).not.toContain(gone);
    }
    expect(html.match(/data-testid="client-movement-label"/g)).toHaveLength(2);
    for (const leaked of [...RAW, 'AWB-SECRET', 'TRK-1']) expect(html, leaked).not.toContain(leaked);
  });

  it('M2-02b V4 Arabic: the Arabic labels are shown and nothing raw leaks', () => {
    arabic();
    const html = movementHtml() + trackingHtml();
    expect(html).toContain('خرجت للتسليم مع المندوب');
    expect(html).toContain('تم التواصل مع العميل ولم يتم الرد');
    // Owner 2026-12-12: no Timeline in the client tracking panel.
    const tracking = trackingHtml();
    for (const gone of ['الجدول الزمني', 'تم الاتفاق مع العميل على تأجيل التسليم', 'محاولة تسليم فاشلة', 'تحديث على الشحنة']) {
      expect(tracking, gone).not.toContain(gone);
    }
    for (const leaked of [...RAW.filter((r) => r !== 'بابل' && r !== 'حمص'), 'خرجت الشحنة للتسليم مع مندوب بابل', 'فرع بابل - حمص', 'AWB-SECRET', 'TRK-1']) {
      expect(html, leaked).not.toContain(leaked);
    }
  });

  it('M2-02b V4 the panels never read a carrier name, code, raw description or payload', () => {
    expect(read('components/ClientShipmentMovementPanel.tsx')).not.toMatch(/originalDescription|event\.code|providerName|providerCode|\.carrier\b/);
    expect(read('components/ClientOrderTrackingPanel.tsx')).not.toMatch(/\.payload|payload\.|\.carrier\b|trackingNumber/);
  });
});

// ---------------------------------------------------------------------------------------------
// V5: RTL
// ---------------------------------------------------------------------------------------------
const RESTYLED = [
  'pages/CreateEcommerceOrderPage.tsx',
  'pages/EcommerceOrderDetailPage.tsx',
  'pages/SettlementsPages.tsx',
  'components/ClientShipmentMovementPanel.tsx',
  'components/ClientOrderTrackingPanel.tsx',
  'components/settlements/ClientStatementView.tsx',
  'components/ClientLinkButton.tsx',
];

function rootDir(html: string): string | undefined {
  return html.match(/^<div[^>]*\sdir="(rtl|ltr)"/)?.[1];
}

describe('M2-02b V5 Arabic renders RTL with logical spacing only', () => {
  const pages = (): Record<string, string> => ({
    create: createPage('/ecommerce-orders/new', '/ecommerce-orders/new'),
    detail: detailPage(order()),
    list: page(<ClientSettlementsPage />, '/settlements', '/settlements', [[['client-settlements'], [settlement({})]]]),
    settlement: page(<ClientSettlementDetailPage />, '/settlements/s-1', '/settlements/:id', [[['client-settlements', 's-1'], detail()]]),
  });

  it('M2-02b V5 each page root carries dir="rtl" in Arabic and dir="ltr" in English', () => {
    for (const [name, html] of Object.entries(pages())) expect(rootDir(html), `${name} en`).toBe('ltr');
    arabic();
    for (const [name, html] of Object.entries(pages())) expect(rootDir(html), `${name} ar`).toBe('rtl');
  });

  it('M2-02b V5 no physical-direction spacing, alignment or position classes remain in the restyled files', () => {
    const physical =
      /(?<![\w-])(?:-?(?:pl|pr|ml|mr)-[\w[./]|-?(?:left|right)-[\w[./]|text-(?:left|right)\b|border-[lr](?:-|\b)|rounded-(?:[lr]|tl|tr|bl|br)(?:-|\b)|space-x-|divide-x)/;
    const hits: string[] = [];
    for (const f of RESTYLED) {
      read(f)
        .split('\n')
        .forEach((line, i) => {
          if (physical.test(line)) hits.push(`${f}:${i + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it('M2-02b V5 no arbitrary pixel sizes, gradients or emoji in the restyled files', () => {
    for (const f of RESTYLED) {
      const src = read(f);
      expect(src, f).not.toMatch(/\[[^\]\s]*\d(?:px|rem|em)\]/);
      expect(src, f).not.toMatch(/gradient/);
      expect(src, f).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});
