import type { QueryKey } from '@tanstack/react-query';

import type { ClientAppModuleId } from './module-route-map';

export const CLIENT_MODULE_QUERY_KEYS: Record<ClientAppModuleId, readonly QueryKey[]> = {
  inbound: [['client', 'inbound-orders'], ['client', 'inbound-orders-chunk']],
  outbound: [['client', 'outbound-orders'], ['client', 'outbound-orders-chunk']],
  oms: [
    ['client', 'ecommerce-orders'],
    ['client', 'outbound-orders'],
    ['client', 'outbound-orders-chunk'],
    // Owner 2026-12-11: the shipment movement card updates live when staff add or delete an entry.
    ['client-oms-shipping-movement'],
    // Owner 2026-12-12: the return form's order picker and the stock shown while creating an order.
    ['client', 'oms-orders'],
    ['client', 'availability'],
  ],
  inventory: [['client', 'stock'], ['client', 'products'], ['client', 'availability']],
  products: [['client', 'products']],
  returns: [['client', 'returns'], ['client', 'oms-returns']],
  dashboard: [['client', 'dashboard']],
  billing: [['client', 'billing'], ['client', 'invoices'], ['client-invoice-breakdown']],
  notifications: [['client', 'notifications'], ['client', 'dashboard', 'notifications']],
  cod: [['client', 'cod-report'], ['client', 'my-profits']],
  session: [['client', 'auth'], ['client', 'me']],
  // Owner 2026-12-12: COD account, payouts and settlements.
  finance: [['client', 'finances'], ['client-settlements'], ['client-finance-features'], ['client', 'cod-report'], ['client', 'my-profits']],
};
