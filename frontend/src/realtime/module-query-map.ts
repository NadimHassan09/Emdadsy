import type { QueryKey } from '@tanstack/react-query';

import { QK } from '../constants/query-keys';
import type { AdminAppModuleId } from './module-route-map';

/** Query key prefixes owned by each admin module (dispose + refetch). */
export const ADMIN_MODULE_QUERY_KEYS: Record<AdminAppModuleId, readonly QueryKey[]> = {
  inbound: [QK.inboundOrders, ['inbound-orders-chunk'], ['workflow-timeline'], QK.workflows.all],
  outbound: [
    QK.outboundOrders,
    ['outbound-orders-chunk'],
    ['workflow-timeline'],
    QK.workflows.all,
    ['outbound-order-detail'],
    ['outbound-task'],
    ['task-order-number'],
  ],
  oms: [
    QK.omsOrders,
    ['oms-orders-chunk'],
    QK.omsDashboard,
    ['oms-returns'],
    ['oms-returns-chunk'],
    // Owner 2026-12-11: the shipment movement card updates live when staff add or delete an entry.
    ['oms-shipping-movement'],
    // Owner 2026-12-12: every card on the order page and the OMS tools updates live.
    QK.omsBatches,
    ['carrier-costs'],
    ['cod-by-order'],
    ['oms-cancellations'],
    ['oms-cancelled-live-shipments'],
    ['oms-cancel-revert-preview'],
    ['oms-delete-check'],
    ['oms-waybill'],
    // Client 2026-12-16: the carrier webhook that brings the tracking number (Sila) is an order
    // event, so the waybill dialog updates at once; its own 10 s check stays as a fallback.
    ['oms-waybill-readiness'],
    ['oms-return'],
    ['m7-restore-locations'],
    ['m1-05-return-receipt'],
    ['m1-05-arrange-return'],
    ['outbound-order-detail'],
    ['locations-for-bulk-plan'],
    QK.shipping.providers,
    ['shipping-providers-list'],
    ['shipping-fee-rates'],
    ['shipping-fee-companies'],
    // D-149: a new order is a new entry of the order intake log.
    QK.orderIntakeLogs.all,
  ],
  inventory: [
    QK.inventoryStock,
    ['inventory-stock-chunk'],
    QK.inventoryStockByProduct,
    ['inventory-stock-by-product-chunk'],
    QK.ledger,
    ['ledger-chunk'],
    ['availability'],
  ],
  tasks: [QK.tasks.all, QK.workers.all, ['outbound-task'], ['tasks-search-resolve'], ['task-order-number']],
  products: [QK.products, ['products-chunk'], ['admin-products-companies']],
  returns: [QK.returns.all, ['oms-returns'], ['oms-returns-chunk']],
  cycle_count: [QK.cycleCount.all],
  adjustments: [QK.adjustments],
  transfers: [['internal-transfers'], QK.inventoryStock],
  dashboard: [QK.dashboardOverview, QK.dashboardOpenOrdersCharts],
  billing: [
    QK.billing.all,
    ['billing-plans-chunk'],
    ['billing-invoices-chunk'],
  ],
  clients: [QK.companies],
  users: [QK.users.all, ['users', 'list']],
  notifications: [QK.notifications.all],
  documents: [
    QK.contracts,
    QK.contractsGrn,
    QK.contractsDn,
    QK.contractsFinalContract,
    ['contracts-grn-chunk'],
    ['contracts-dn-chunk'],
    ['final-contracts-chunk'],
    ['documents'],
    ['document-slot'],
  ],
  forms: [QK.forms.all],
  backups: [QK.backups.all],
  cod: [['oms-cod'], ['oms-cod-records'], ['oms-cod-records-chunk'], ['cod']],
  audit: [QK.auditLogs.all],
  session: [['auth'], ['me']],
  presence: [QK.presenceOnlineUsers],
  warehouses: [QK.warehouses],
  locations: [QK.locations.all, ['locations-children-chunk']],
  // Owner 2026-12-12: settlements, carrier costs, payouts and COD money pages.
  finance: [['finance'], ['carrier-costs'], ['cod-by-order'], ['oms-cod'], ['oms-cod-records']],
};
