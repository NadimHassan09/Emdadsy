/** Milestone 11: client settlements (FIN-0141, FIN-0142), export/print (FIN-0218), notification link (Q-36). */
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ClientStatementView } from '../components/settlements/ClientStatementView';
import { clientNotificationHref } from '../services/clientNotificationsService';
import { clientOwesText, type ClientStatement } from '../services/clientSettlementsService';
import { canAccessClientPath, clientNavForRole } from './rbac';

const src = (rel: string) => readFileSync(resolve(__dirname, '..', rel), 'utf8');

const statement: ClientStatement = {
  audience: 'client',
  summary: { codCollected: '10.00', charges: '5.00', adjustments: '-4.00', net: '1.00', whoOwes: 'emdad_owes_client' },
  overview: { lineCount: 2, byTable: [{ key: 'oms', count: 1, net: '5.00' }, { key: 'other', count: 1, net: '-4.00' }], net: '1.00' },
  cod: { rows: [{ id: 'a', description: 'Order 1', codAmount: '10.00', codFee: '1.00' }], total: '10.00', codFeeTotal: '1.00' },
  fees: { fulfillment: '1.00', shipping: '3.00', codFee: '1.00', subscription: '0.00', total: '5.00' },
  tables: [
    {
      key: 'oms',
      columns: ['codAmount', 'fulfillmentFee', 'shippingFee', 'codFee', 'net'],
      rows: [{ id: 'a', lineType: 'oms_order', table: 'oms', description: 'Order 1', codAmount: '10.00', fulfillmentFee: '1.00', shippingFee: '3.00', codFee: '1.00', subscriptionFee: '0.00', adjustment: '0.00', net: '5.00', reason: null }],
      net: '5.00',
    },
  ],
  reconciles: true,
};

describe('FIN-0142 the client statement', () => {
  it('FIN-0142 every section ends on the same net in the client sign', () => {
    const tabs = renderToStaticMarkup(<ClientStatementView statement={statement} isArabic={false} />);
    expect(tabs).toContain('client-statement-tab-summary');
    expect(tabs).toMatch(/data-testid="client-statement-overview-net"[^>]*>1\.00</);
    const all = renderToStaticMarkup(<ClientStatementView statement={statement} isArabic={false} printAll />);
    expect(all).toMatch(/data-testid="client-statement-summary-net"[^>]*>1\.00</);
    expect(all).toContain('Emdad owes you');
    expect(all).not.toContain('client-statement-tab-');
  });

  it('FIN-0142 the client never sees carrier cost or margin', () => {
    const all = renderToStaticMarkup(<ClientStatementView statement={statement} isArabic={false} printAll />);
    expect(all).not.toMatch(/carrier|margin/i);
    expect(src('services/clientSettlementsService.ts')).not.toMatch(/carrierCost|margin/);
  });

  it('FIN-0142 the result is worded from the client side', () => {
    expect(clientOwesText('12.50', 'emdad_owes_client', false)).toBe('Emdad owes you $12.50');
    expect(clientOwesText('-3.00', 'client_owes_emdad', false)).toBe('You owe Emdad $3.00');
    expect(clientOwesText('0.00', 'even', false)).toBe('Nothing owed');
  });
});

describe('FIN-0141 FIN-0218 Q-36 pages, menu and notifications', () => {
  it('FIN-0141 the Settlements menu exists for both client roles and is gated by the server switch', () => {
    expect(clientNavForRole('client_admin').some((i) => i.to === '/settlements')).toBe(true);
    expect(clientNavForRole('client_staff').some((i) => i.to === '/settlements')).toBe(true);
    expect(canAccessClientPath('client_staff', '/settlements/abc')).toBe(true);
    const layout = src('components/PortalLayout.tsx');
    expect(layout).toContain('fetchClientFinanceFeatures');
    expect(layout).toContain('settlementsEnabled ? byPath');
  });

  it('FIN-0218 the detail page exports Excel and has a printable view', () => {
    const page = src('pages/SettlementsPages.tsx');
    expect(page).toContain('downloadClientSettlement');
    expect(page).toContain('fetchClientSettlementPdf'); // P-007: the printable view is the server's PDF
    expect(src('App.tsx')).toContain('path="settlements/:id/print"');
  });

  it('FIN-0141 Q-36 a settlement notification opens the settlement', () => {
    const href = clientNotificationHref({ id: 'n', type: 'settlement_issued', referenceType: 'settlement', referenceId: 's-1' } as never);
    expect(href).toBe('/settlements/s-1');
  });
});
