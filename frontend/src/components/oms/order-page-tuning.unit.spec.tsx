// @vitest-environment jsdom
/** Owner 2026-12-12: order page tuning (movement colours and icons, collapsible timeline, list money columns). */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi, type OmsOrderDetail, type OmsShipmentMovementEvent } from '../../api/oms';
import { movementSourceLabel } from '../../lib/oms-movement-entry';
import { MOVEMENT_STYLES, movementStyle } from '../../lib/oms-movement-style';
import { moneyCell } from '../../lib/order-money-cell';
import { ToastProvider } from '../ToastProvider';
import { OmsOrderTrackingPanel } from './OmsOrderTrackingPanel';
import { OmsShipmentMovementPanel } from './OmsShipmentMovementPanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const read = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8');

const STAFF_KEYS = [
  'left_main_warehouse',
  'arrived_departure_centre',
  'in_transit_between_governorates',
  'arrived_delivery_city',
  'contacted_delivery_agreed',
  'contacted_no_answer',
  'phone_off_message_sent',
  'delivery_postponed',
  'undeliverable_phone_closed',
  'returned_customer_refused',
  'failed_attempt',
];

function order(partial: Partial<OmsOrderDetail> = {}): OmsOrderDetail {
  return {
    id: 'o-1',
    orderNumber: 'OMS-1',
    status: 'out_for_delivery',
    companyId: 'c-1',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    timeline: [
      { id: 't1', eventType: 'oms.created', createdAt: '2026-12-01T10:00:00.000Z' },
      { id: 't2', eventType: 'oms.shipped', createdAt: '2026-12-02T10:00:00.000Z' },
    ],
    ...partial,
  } as unknown as OmsOrderDetail;
}

function renderPanel(events: OmsShipmentMovementEvent[]): void {
  vi.spyOn(OmsApi, 'getShippingMovement').mockResolvedValue({
    events,
    canAddEntry: true,
    staffLabels: [{ key: 'left_main_warehouse', ar: 'a', en: 'b' }],
  } as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <OmsShipmentMovementPanel order={order()} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('Owner 2026-12-12 shipment movement: each built-in status has its own colour and icon', () => {
  it('every staff built-in label has a style, and no two of them look the same', () => {
    const looks = STAFF_KEYS.map((k) => {
      expect(MOVEMENT_STYLES[k], k).toBeDefined();
      return `${movementStyle(k).tone}|${movementStyle(k).icon}`;
    });
    expect(new Set(looks).size).toBe(STAFF_KEYS.length);
    expect(movementStyle('generic_delivered').tone).toBe('emerald');
    expect(movementStyle('something_new')).toEqual({ tone: 'slate', icon: 'fa-circle-info' });
    expect(movementStyle(null)).toEqual({ tone: 'slate', icon: 'fa-circle-info' });
  });

  it.each([
    ['babel_arrived_departure_centre', 'teal', 'fa-building-flag'],
    ['babel_arrived_delivery_city', 'sky', 'fa-city'],
    ['babel_en_route', 'blue', 'fa-truck-fast'],
    ['babel_out_for_delivery', 'violet', 'fa-truck'],
    ['babel_delivery_contact', 'teal', 'fa-phone'],
    ['babel_delivered', 'emerald', 'fa-circle-check'],
    ['babel_returned_to_warehouse', 'orange', 'fa-warehouse'],
    ['babel_arrived_delivery_point', 'sky', 'fa-location-dot'],
  ])('%s keeps its look (the shared styles name no carrier, the admin removes the prefix)', async (labelKey, tone, icon) => {
    expect(movementStyle(labelKey)).toEqual({ tone, icon });
    renderPanel([{ timestamp: '2026-12-02T10:00:00.000Z', title: 'x', labelKey } as OmsShipmentMovementEvent]);
    expect((await screen.findByTestId('movement-card')).dataset.tone).toBe(tone);
    expect(screen.getByTestId('movement-icon').innerHTML).toContain(icon);
  });

  it('a movement row shows its icon and colour; an automatic entry is tagged Automatic', async () => {
    const events: OmsShipmentMovementEvent[] = [
      {
        timestamp: '2026-12-02T10:00:00.000Z',
        title: 'x',
        labelKey: 'left_main_warehouse',
        labelEn: 'Left the main warehouse for the departure centre',
        labelAr: 'خرجت من المستودع الرئيسي إلى مركز الانطلاق',
        source: 'emdad',
        sourceKind: 'auto',
        color: 'info',
        entryId: 'mv-1',
        removable: true,
      } as OmsShipmentMovementEvent,
    ];
    renderPanel(events);
    const card = await screen.findByTestId('movement-card');
    expect(card).toHaveAttribute('data-tone', 'indigo');
    expect(card.className).toContain('bg-indigo-50');
    expect(screen.getByTestId('movement-icon').querySelector('i')?.className).toContain('fa-warehouse');
    expect(screen.getByTestId('movement-source')).toHaveTextContent('Automatic');
    // Staff may delete the automatic entry like any staff entry.
    expect(screen.getByTestId('movement-remove')).toBeInTheDocument();
    expect(movementSourceLabel({ sourceKind: 'auto' } as OmsShipmentMovementEvent, true)).toBe('تلقائي');
  });
});

describe('D-141 the admin movement badge names who added the step', () => {
  it('a staff step shows "by <account name>", a carrier event only "Carrier"', () => {
    const ev = (over: Partial<OmsShipmentMovementEvent>) => ({ ...over }) as OmsShipmentMovementEvent;
    expect(movementSourceLabel(ev({ sourceKind: 'staff', actorName: 'Nadim Hassan' }), true)).toBe('بواسطة Nadim Hassan');
    expect(movementSourceLabel(ev({ sourceKind: 'staff', actorName: 'Nadim Hassan' }), false)).toBe('By Nadim Hassan');
    expect(movementSourceLabel(ev({ sourceKind: 'staff', actorName: null }), true)).toBe('موظف');
    expect(movementSourceLabel(ev({ sourceKind: 'carrier', actorName: 'ignored' }), true)).toBe('الناقل');
  });
});

describe('Owner 2026-12-12 the order timeline starts collapsed and the button shows or hides it', () => {
  it('collapsed by default, then opens and closes', () => {
    render(<OmsOrderTrackingPanel order={order()} />);
    const toggle = screen.getByTestId('order-timeline-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('Show (2)');
    expect(screen.queryByText('oms created')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('oms created')).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByText('oms created')).toBeNull();
  });
});

describe('Owner 2026-12-12 OMS orders list: COD, carrier fee and EMDAD shipping fee instead of one Total', () => {
  it('money cells show 2 decimals and the currency, or a dash', () => {
    expect(moneyCell('10', 'USD')).toBe('10.00 USD');
    expect(moneyCell(3.456, 'USD')).toBe('3.46 USD');
    expect(moneyCell(null, 'USD')).toBe('—');
    expect(moneyCell('', 'USD')).toBe('—');
    expect(moneyCell('abc', 'USD')).toBe('—');
  });

  it('the list keeps COD only (client 2026-12-19: no carrier fee or EMDAD shipping fee column), no Total column, and no floating "Edit shipping fee" button', () => {
    const src = read('../../pages/OmsOrdersListPage.tsx');
    expect(src).toMatch(/key: 'cod'/);
    expect(src).not.toMatch(/key: 'carrierFee'/);
    expect(src).not.toMatch(/key: 'shippingFee',\s*label: t\('EMDAD shipping fee'/);
    // The row menu's Edit window has the shipping fee as a field (D-151).
    expect(src).toContain('<OmsOrderEditWindow');
    expect(src).not.toContain('oms-carrier-fee');
    for (const label of ['Carrier fee', 'EMDAD shipping fee', 'رسوم شركة الشحن', 'رسوم شحن إمداد']) expect(src).not.toContain(label);
    expect(src).not.toContain('row.total ?');
    expect(src).not.toContain('btn-edit-shipping-fee-floating');
    expect(src).toContain('btn-edit-shipping-fee-bulk');
    expect(read('../../pages/OmsBatchDetailPage.tsx')).not.toContain('btn-batch-edit-shipping-fee-floating');
  });
});

describe('Client 2026-12-20 OMS orders list: the carrier is "الناقل", never "شركة الشحن"', () => {
  it('the column, the filter and its chip say الناقل (English stays Carrier)', () => {
    const src = read('../../pages/OmsOrdersListPage.tsx');
    expect(src).toMatch(/key: 'carrier',\s*label: t\('Carrier', 'الناقل'\)/);
    expect(src).toContain("t('Carrier: all', 'الناقل: الكل')");
    expect(src).not.toContain("t('Carrier', 'شركة الشحن')");
    expect(src).not.toContain("'شركة الشحن: الكل'");
  });
});

describe('Client 2026-12-19 OMS orders list: governorate and city / area as two columns', () => {
  it('the list shows Governorate (city) and City / Region (district), with the same labels as the order page', () => {
    const src = read('../../pages/OmsOrdersListPage.tsx');
    expect(src).toMatch(/key: 'city',\s*label: t\('Governorate', 'المحافظة'\),\s*render: \(row\) => row\.city\?\.trim\(\) \|\| '—'/);
    expect(src).toMatch(/key: 'district',\s*label: t\('City \/ Region', 'المدينة \/ المنطقة'\),\s*render: \(row\) => row\.district\?\.trim\(\) \|\| '—'/);
    expect(src.indexOf("key: 'district'")).toBeGreaterThan(src.indexOf("key: 'city',"));
    expect(src).not.toMatch(/key: 'city',\s*label: t\('City', 'المدينة'\)/);
    // The city filter searches the governorate, so its field and chip say Governorate too.
    expect(src).toContain("<Field label={t('Governorate', 'المحافظة')} htmlFor={fid('city')}>");
    expect(src).not.toContain("t('City', 'المدينة')");
  });
});
