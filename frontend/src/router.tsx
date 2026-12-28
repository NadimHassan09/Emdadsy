import { LegacyMoneyRoute } from './components/finance/LegacyFinance';
import { lazy, type ReactNode } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';

import { RequireAuth } from './auth/RequireAuth';
import { RoleHomeRedirect } from './auth/RoleHomeRedirect';
import { Layout } from './components/Layout';
import { isOmsCodReturnsUiEnabled } from './lib/oms-cod-returns-ui';

const omsCodReturnsElement = (page: ReactNode) =>
  isOmsCodReturnsUiEnabled() ? page : <Navigate to="/dashboard/overview" replace />;

const omsCodReturnsRedirect = (enabledTarget: string) => (
  <Navigate
    to={isOmsCodReturnsUiEnabled() ? enabledTarget : '/dashboard/overview'}
    replace
  />
);

import { triggerAppUpdate } from './hooks/useUpdateDetector';

// ─────────────────────────────────────────────────────────────────────────────
// Lazy page imports — each page becomes a separate JS chunk at build time.
// Suspense boundary lives in Layout.tsx wrapping the <Outlet />.
// ─────────────────────────────────────────────────────────────────────────────

function lazyPage<M extends Record<string, React.ComponentType>>(
  loader: () => Promise<M>,
  name: keyof M,
) {
  return lazy(async () => {
    try {
      const mod = await loader();
      return { default: mod[name] };
    } catch (err: unknown) {
      // If a deployment removed/changed chunk hashes, signal the update detector
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes('dynamically imported module') ||
        msg.includes('Loading chunk') ||
        msg.includes('Failed to fetch')
      ) {
        triggerAppUpdate();
      }
      throw err;
    }
  });
}

const BusinessDashboardPage   = lazyPage(() => import('./pages/BusinessDashboardPage'),   'BusinessDashboardPage');
const ProductsPage            = lazyPage(() => import('./pages/ProductsPage'),            'ProductsPage');
const ProductDetailPage       = lazyPage(() => import('./pages/ProductDetailPage'),       'ProductDetailPage');
const LocationsPage           = lazyPage(() => import('./pages/LocationsPage'),           'LocationsPage');
const WarehouseLocationsPage  = lazyPage(() => import('./pages/WarehouseLocationsPage'),  'WarehouseLocationsPage');
const WarehousesPage          = lazyPage(() => import('./pages/WarehousesPage'),          'WarehousesPage');
const InventoryPage           = lazyPage(() => import('./pages/InventoryPage'),           'InventoryPage');
const InventoryLedgerPage     = lazyPage(() => import('./pages/InventoryLedgerPage'),     'InventoryLedgerPage');
const InventoryProductDetailPage = lazyPage(() => import('./pages/InventoryProductDetailPage'), 'InventoryProductDetailPage');
const InventoryLedgerEntryPage = lazyPage(() => import('./pages/InventoryLedgerEntryPage'), 'InventoryLedgerEntryPage');
const InventoryLedgerReferencePage = lazyPage(() => import('./pages/InventoryLedgerReferencePage'), 'InventoryLedgerReferencePage');
const AdjustmentsPage         = lazyPage(() => import('./pages/AdjustmentsPage'),         'AdjustmentsPage');
const AdjustmentDetailPage    = lazyPage(() => import('./pages/AdjustmentDetailPage'),    'AdjustmentDetailPage');
const InboundListPage         = lazyPage(() => import('./pages/InboundListPage'),         'InboundListPage');
const InboundCreatePage       = lazyPage(() => import('./pages/orders/InboundCreatePage'), 'InboundCreatePage');
const InboundDetailPage       = lazyPage(() => import('./pages/InboundDetailPage'),       'InboundDetailPage');
const OutboundListPage        = lazyPage(() => import('./pages/OutboundListPage'),        'OutboundListPage');
const OutboundCreatePage      = lazyPage(() => import('./pages/orders/OutboundCreatePage'), 'OutboundCreatePage');
const OmsOrdersListPage       = lazyPage(() => import('./pages/OmsOrdersListPage'),       'OmsOrdersListPage');
const OmsOrderCreatePage      = lazyPage(() => import('./pages/OmsOrderCreatePage'),      'OmsOrderCreatePage');
const OmsOrderDetailPage      = lazyPage(() => import('./pages/OmsOrderDetailPage'),      'OmsOrderDetailPage');
const OmsWaybillPage          = lazyPage(() => import('./pages/OmsWaybillPage'),          'OmsWaybillPage');
const OmsBatchesPage          = lazyPage(() => import('./pages/OmsBatchesPage'),          'OmsBatchesPage');
const OmsBatchDetailPage      = lazyPage(() => import('./pages/OmsBatchDetailPage'),      'OmsBatchDetailPage');
const OutboundDetailPage      = lazyPage(() => import('./pages/OutboundDetailPage'),      'OutboundDetailPage');
const TasksListPage           = lazyPage(() => import('./pages/TasksListPage'),           'TasksListPage');
const TaskDetailPage          = lazyPage(() => import('./pages/TaskDetailPage'),          'TaskDetailPage');
const TaskExecutePage         = lazyPage(() => import('./pages/TaskExecutePage'),         'TaskExecutePage');
const InternalTransferPage    = lazyPage(() => import('./pages/InternalTransferPage'),    'InternalTransferPage');
const ReportsLayout                 = lazyPage(() => import('./pages/reports/ReportsLayout'),                 'ReportsLayout');
const AiReportsPage                 = lazyPage(() => import('./pages/reports/AiReportsPage'),                 'AiReportsPage');
const AiApiKeysPage                 = lazyPage(() => import('./pages/reports/AiApiKeysPage'),                 'AiApiKeysPage');
const OmsCodPage                    = lazyPage(() => import('./pages/OmsCodReturnsPages'),                   'OmsCodPage');
const OmsCodDetailPage              = lazyPage(() => import('./pages/OmsCodDetailPage'),                     'OmsCodDetailPage');
const OmsReturnsPage                = lazyPage(() => import('./pages/OmsCodReturnsPages'),                   'OmsReturnsPage');
const OmsReturnDetailPage           = lazyPage(() => import('./pages/OmsReturnDetailPage'),                  'OmsReturnDetailPage');
const OmsReturnPlanEditPage         = lazyPage(() => import('./pages/oms/OmsReturnPlanEditPage'),            'OmsReturnPlanEditPage');
const ClientsPage             = lazyPage(() => import('./pages/ClientsPage'),             'ClientsPage');
const CompanyDetailPage       = lazyPage(() => import('./pages/CompanyDetailPage'),       'CompanyDetailPage');
const WarehouseUsersPage      = lazyPage(() => import('./pages/UsersPage'),               'WarehouseUsersPage');
const ClientUsersPage         = lazyPage(() => import('./pages/UsersPage'),               'ClientUsersPage');
const WarehouseUserDetailPage = lazyPage(() => import('./pages/UserDetailPage'),         'WarehouseUserDetailPage');
const ClientUserDetailPage    = lazyPage(() => import('./pages/UserDetailPage'),          'ClientUserDetailPage');
const NotificationsPage         = lazyPage(() => import('./modules/notifications/NotificationsPage'), 'NotificationsPage');
const ProfilePage               = lazyPage(() => import('./pages/ProfilePage'),               'ProfilePage');
const LoginPage               = lazyPage(() => import('./pages/LoginPage'),               'LoginPage');
const AuditLogsPage           = lazyPage(() => import('./pages/AuditLogsPage'),           'AuditLogsPage');
const OrderIntakeLogsPage     = lazyPage(() => import('./pages/OrderIntakeLogsPage'),     'OrderIntakeLogsPage');
const OrderIntakeLogDetailPage = lazyPage(() => import('./pages/OrderIntakeLogDetailPage'), 'OrderIntakeLogDetailPage');
const FinalContractPage     = lazyPage(() => import('./pages/FinalContractPage'),     'FinalContractPage');
const ContractsPage           = lazyPage(() => import('./pages/ContractsPage'),           'ContractsPage');
const SettingsLayout          = lazyPage(() => import('./pages/settings/SettingsLayout'), 'SettingsLayout');
const BackupHistoryPage       = lazyPage(() => import('./pages/settings/BackupHistoryPage'), 'BackupHistoryPage');
const BackupSchedulesPage     = lazyPage(() => import('./pages/settings/BackupSchedulesPage'), 'BackupSchedulesPage');
const BackupRetentionPage     = lazyPage(() => import('./pages/settings/BackupRetentionPage'), 'BackupRetentionPage');
const BackupHealthPage        = lazyPage(() => import('./pages/settings/BackupHealthPage'), 'BackupHealthPage');
const OrderCurrencyPage       = lazyPage(() => import('./pages/settings/OrderCurrencyPage'), 'OrderCurrencyPage');
const GoogleOAuthSettingsPage  = lazyPage(() => import('./pages/settings/GoogleOAuthSettingsPage'), 'GoogleOAuthSettingsPage');
const BackupGoogleDrivePage   = lazyPage(() => import('./pages/settings/BackupGoogleDrivePage'), 'BackupGoogleDrivePage');
const ShippingCompaniesPage   = lazyPage(() => import('./pages/shipping/ShippingCompaniesPage'), 'ShippingCompaniesPage');
const ShippingFeeRatePage     = lazyPage(() => import('./pages/shipping/ShippingFeeRatePage'), 'ShippingFeeRatePage');
const ReleaseCatchUpPage      = lazyPage(() => import('./pages/shipping/ReleaseCatchUpPage'), 'ReleaseCatchUpPage');
const CycleCountListPage      = lazyPage(() => import('./pages/cycle-count/CycleCountListPage'), 'CycleCountListPage');
const CycleCountDetailPage    = lazyPage(() => import('./pages/cycle-count/CycleCountDetailPage'), 'CycleCountDetailPage');
const CycleCountExecutePage   = lazyPage(() => import('./pages/cycle-count/CycleCountExecutePage'), 'CycleCountExecutePage');
const CycleCountMyTasksPage   = lazyPage(() => import('./pages/cycle-count/CycleCountMyTasksPage'), 'CycleCountMyTasksPage');
const ReturnsListPage         = lazyPage(() => import('./pages/returns/ReturnsListPage'), 'ReturnsListPage');
const ReturnDetailPage        = lazyPage(() => import('./pages/returns/ReturnDetailPage'), 'ReturnDetailPage');
const ReturnProcessPage       = lazyPage(() => import('./pages/returns/ReturnProcessPage'), 'ReturnProcessPage');
const BillingPlansPage          = lazyPage(() => import('./pages/billing/BillingPlansPage'), 'BillingPlansPage');
const BillingPlanDetailPage     = lazyPage(() => import('./pages/billing/BillingPlanDetailPage'), 'BillingPlanDetailPage');
const BillingPlanEditPage       = lazyPage(() => import('./pages/billing/BillingPlanEditPage'), 'BillingPlanEditPage');
const BillingInvoicesPage       = lazyPage(() => import('./pages/billing/BillingInvoicesPage'), 'BillingInvoicesPage');
const BillingInvoiceDetailPage  = lazyPage(() => import('./pages/billing/BillingInvoiceDetailPage'), 'BillingInvoiceDetailPage');
const BillingOnDemandInvoicePage = lazyPage(() => import('./pages/billing/BillingOnDemandInvoicePage'), 'BillingOnDemandInvoicePage');
const BillingChargeRulesPage    = lazyPage(() => import('./pages/billing/BillingChargeRulesPage'), 'BillingChargeRulesPage');
const BillingDashboardPage      = lazyPage(() => import('./pages/billing/BillingDashboardPage'), 'BillingDashboardPage');
const FormsPage                 = lazyPage(() => import('./pages/forms/FormsPage'), 'FormsPage');
const FinancialOverviewPage     = lazyPage(() => import('./pages/finance/FinancialOverviewPage'), 'FinancialOverviewPage');
const ClientAccountsPage        = lazyPage(() => import('./pages/finance/ClientAccountsPage'), 'ClientAccountsPage');
const FinancialTransactionsPage = lazyPage(() => import('./pages/finance/FinancialTransactionsPage'), 'FinancialTransactionsPage');
const CodFinancialPage          = lazyPage(() => import('./pages/finance/CodFinancialPage'), 'CodFinancialPage');
const PayoutManagementPage      = lazyPage(() => import('./pages/finance/PayoutManagementPage'), 'PayoutManagementPage');
const CarrierCostsPage          = lazyPage(() => import('./pages/finance/CarrierCostsPage'), 'CarrierCostsPage');
const FloatReconciliationPage   = lazyPage(() => import('./pages/finance/FloatReconciliationPage'), 'FloatReconciliationPage');
const FinancialSettingsPage     = lazyPage(() => import('./pages/finance/FinancialSettingsPage'), 'FinancialSettingsPage');
const NeedsAttentionPage        = lazyPage(() => import('./pages/finance/NeedsAttentionPage'), 'NeedsAttentionPage');
const SettlementsPage           = lazyPage(() => import('./pages/finance/SettlementsPage'), 'SettlementsPage');
const SettlementDetailPage      = lazyPage(() => import('./pages/finance/SettlementDetailPage'), 'SettlementDetailPage');
const SettlementPrintPage       = lazyPage(() => import('./pages/finance/SettlementPrintPage'), 'SettlementPrintPage');
const FinanceDashboardPage      = lazyPage(() => import('./pages/finance/FinanceDashboardPage'), 'FinanceDashboardPage');
const EligibleItemsPage         = lazyPage(() => import('./pages/finance/EligibleItemsPage'), 'EligibleItemsPage');

/** Data router required for `useBlocker` (task execution exit guard). */
export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    path: '/',
    element: (
      <RequireAuth>
        <Layout />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <RoleHomeRedirect /> },
      { path: 'dashboard', element: <Navigate to="/dashboard/overview" replace /> },
      { path: 'dashboard/overview', element: <BusinessDashboardPage /> },
      { path: 'products', element: <ProductsPage /> },
      { path: 'products/:sku', element: <ProductDetailPage /> },
      { path: 'locations', element: <LocationsPage /> },
      { path: 'locations/:warehouseId', element: <WarehouseLocationsPage /> },
      { path: 'warehouses', element: <WarehousesPage /> },
      { path: 'inventory', element: <Navigate to="/inventory/stock" replace /> },
      { path: 'inventory/ledger/line/:ledgerId/:createdAt', element: <InventoryLedgerEntryPage /> },
      { path: 'inventory/ledger/:referenceType/:referenceId', element: <InventoryLedgerReferencePage /> },
      { path: 'inventory/ledger', element: <InventoryLedgerPage /> },
      { path: 'inventory/product/:productId', element: <InventoryProductDetailPage /> },
      { path: 'inventory/stock', element: <InventoryPage /> },
      { path: 'adjustments', element: <Navigate to="/inventory/adjustments" replace /> },
      { path: 'inventory/adjustments', element: <AdjustmentsPage /> },
      { path: 'inventory/adjustments/:id', element: <AdjustmentDetailPage /> },
      { path: 'inbound', element: <Navigate to="/orders/inbound" replace /> },
      { path: 'inbound/create', element: <Navigate to="/orders/inbound/new" replace /> },
      { path: 'outbound', element: <Navigate to="/orders/outbound" replace /> },
      { path: 'outbound/create', element: <Navigate to="/orders/outbound/new" replace /> },
      { path: 'orders', element: <Navigate to="/orders/inbound" replace /> },
      { path: 'orders/inbound', element: <InboundListPage /> },
      { path: 'orders/inbound/new', element: <InboundCreatePage /> },
      { path: 'orders/inbound/:id/edit', element: <InboundDetailPage /> },
      { path: 'orders/inbound/:id', element: <InboundDetailPage /> },
      { path: 'orders/outbound', element: <OutboundListPage /> },
      { path: 'orders/outbound/new', element: <OutboundCreatePage /> },
      { path: 'orders/outbound/:id/edit', element: <OutboundCreatePage /> },
      { path: 'orders/directed-outbound', element: <Navigate to="/orders/outbound" replace /> },
      { path: 'orders/outbound/:id', element: <OutboundDetailPage /> },
      { path: 'orders/oms', element: <OmsOrdersListPage /> },
      { path: 'orders/oms/new', element: <OmsOrderCreatePage /> },
      { path: 'orders/oms/:id', element: <OmsOrderDetailPage /> },
      { path: 'orders/oms/:id/waybill', element: <OmsWaybillPage /> },
      { path: 'oms', element: <Navigate to="/dashboard/overview" replace /> },
      { path: 'oms/dashboard', element: <Navigate to="/dashboard/overview" replace /> },
      { path: 'oms/batches', element: <OmsBatchesPage /> },
      { path: 'oms/batches/:id', element: <OmsBatchDetailPage /> },
      { path: 'oms/cod', element: omsCodReturnsElement(<OmsCodPage />) },
      { path: 'oms/cod/:id', element: omsCodReturnsElement(<OmsCodDetailPage />) },
      { path: 'oms/returns', element: omsCodReturnsElement(<OmsReturnsPage />) },
      { path: 'oms/returns/:id/edit', element: omsCodReturnsElement(<OmsReturnPlanEditPage />) },
      { path: 'oms/returns/:id', element: omsCodReturnsElement(<OmsReturnDetailPage />) },
      { path: 'oms/orders/:id', element: <OmsOrderDetailPage /> },
      { path: 'oms/orders/:id/waybill', element: <OmsWaybillPage /> },
      { path: 'reports/oms/cod', element: omsCodReturnsRedirect('/oms/cod') },
      { path: 'reports/oms/returns', element: omsCodReturnsRedirect('/oms/returns') },
      { path: 'contracts', element: <Navigate to="/contracts/grn" replace /> },
      { path: 'contracts/grn', element: <ContractsPage /> },
      { path: 'contracts/dn', element: <ContractsPage /> },
      { path: 'contracts/final-contract', element: <FinalContractPage /> },
      { path: 'tasks', element: <TasksListPage /> },
      { path: 'tasks/:id/execute', element: <TaskExecutePage /> },
      { path: 'tasks/:id', element: <TaskDetailPage /> },
      { path: 'cycle-count', element: <CycleCountListPage /> },
      { path: 'cycle-count/my-tasks', element: <CycleCountMyTasksPage /> },
      { path: 'cycle-count/:id/execute', element: <CycleCountExecutePage /> },
      { path: 'cycle-count/:id', element: <CycleCountDetailPage /> },
      { path: 'returns', element: <ReturnsListPage /> },
      { path: 'returns/:id/process', element: <ReturnProcessPage /> },
      { path: 'returns/:id', element: <ReturnDetailPage /> },
      { path: 'internal', element: <InternalTransferPage /> },
      { path: 'directed-outbound', element: <Navigate to="/orders/outbound" replace /> },
      {
        path: 'reports',
        element: <ReportsLayout />,
        children: [
          { index: true, element: <AiReportsPage /> },
          { path: 'api-keys', element: <AiApiKeysPage /> },
          { path: 'cod-report', element: omsCodReturnsRedirect('/oms/cod') },
          { path: 'returns-report', element: omsCodReturnsRedirect('/oms/returns') },
          { path: '*', element: <Navigate to="/reports" replace /> },
        ],
      },
      { path: 'clients', element: <ClientsPage /> },
      { path: 'clients/:id', element: <CompanyDetailPage /> },
      { path: 'forms', element: <FormsPage /> },
      { path: 'finance', element: <Navigate to="/finance/overview" replace /> },
      { path: 'finance/overview', element: <LegacyMoneyRoute><FinancialOverviewPage /></LegacyMoneyRoute> },
      { path: 'finance/accounts', element: <LegacyMoneyRoute><ClientAccountsPage /></LegacyMoneyRoute> },
      { path: 'finance/transactions', element: <LegacyMoneyRoute><FinancialTransactionsPage /></LegacyMoneyRoute> },
      { path: 'finance/cod', element: <LegacyMoneyRoute><CodFinancialPage /></LegacyMoneyRoute> },
      { path: 'finance/payouts', element: <LegacyMoneyRoute><PayoutManagementPage /></LegacyMoneyRoute> },
      { path: 'finance/carrier-costs', element: <CarrierCostsPage /> },
      { path: 'finance/float', element: <LegacyMoneyRoute><FloatReconciliationPage /></LegacyMoneyRoute> },
      { path: 'finance/policies', element: <LegacyMoneyRoute><FinancialSettingsPage /></LegacyMoneyRoute> },
      { path: 'finance/needs-attention', element: <NeedsAttentionPage /> },
      { path: 'finance/settlements', element: <SettlementsPage /> },
      { path: 'finance/settlements/dashboard', element: <FinanceDashboardPage /> },
      { path: 'finance/settlements/:id/print', element: <SettlementPrintPage /> },
      { path: 'finance/settlements/:id', element: <SettlementDetailPage /> },
      { path: 'finance/eligibility', element: <EligibleItemsPage /> },
      // M1-06 (D-132, D-136 g): the custom roles page is hidden (its permissions are enforced nowhere).
      { path: 'users/custom-roles', element: <Navigate to="/users/warehouse_users" replace /> },
      { path: 'billing', element: <Navigate to="/billing/dashboard" replace /> },
      { path: 'billing/dashboard', element: <LegacyMoneyRoute><BillingDashboardPage /></LegacyMoneyRoute> },
      { path: 'billing/plans', element: <BillingPlansPage /> },
      // FIN-0065: the separate New plan page and the templates page are retired.
      { path: 'billing/plans/new', element: <Navigate to="/clients?create=1" replace /> },
      { path: 'billing/plans/:clientId/edit', element: <BillingPlanEditPage /> },
      { path: 'billing/plans/:clientId', element: <BillingPlanDetailPage /> },
      { path: 'billing/templates', element: <Navigate to="/billing/plans" replace /> },
      { path: 'billing/invoices', element: <LegacyMoneyRoute><BillingInvoicesPage /></LegacyMoneyRoute> },
      { path: 'billing/invoices/on-demand', element: <LegacyMoneyRoute><BillingOnDemandInvoicePage /></LegacyMoneyRoute> },
      // Spec alias: INVOICE_REDESIGN_SPEC §5 treats /new as the on-demand create flow.
      { path: 'billing/invoices/new', element: <Navigate to="/billing/invoices/on-demand" replace /> },
      { path: 'billing/charge-rules', element: <LegacyMoneyRoute><BillingChargeRulesPage /></LegacyMoneyRoute> },
      { path: 'billing/invoices/:id', element: <LegacyMoneyRoute><BillingInvoiceDetailPage /></LegacyMoneyRoute> },
      { path: 'users', element: <Navigate to="/users/warehouse_users" replace /> },
      { path: 'users/warehouse_users', element: <WarehouseUsersPage /> },
      { path: 'users/warehouse_users/:id', element: <WarehouseUserDetailPage /> },
      { path: 'users/client_users', element: <ClientUsersPage /> },
      { path: 'users/client_users/:id', element: <ClientUserDetailPage /> },
      { path: 'audit-logs', element: <AuditLogsPage /> },
      { path: 'order-intake-logs', element: <OrderIntakeLogsPage /> },
      { path: 'order-intake-logs/:id', element: <OrderIntakeLogDetailPage /> },
      { path: 'notifications', element: <NotificationsPage /> },
      { path: 'profile', element: <ProfilePage /> },
      {
        path: 'backups',
        element: <SettingsLayout />,
        children: [
          { index: true, element: <BackupHistoryPage /> },
          { path: 'upload', element: <Navigate to="/backups" replace /> },
          { path: 'restore', element: <Navigate to="/backups" replace /> },
          { path: 'factory-reset', element: <Navigate to="/backups" replace /> },
          { path: 'schedules', element: <BackupSchedulesPage /> },
          { path: 'retention', element: <BackupRetentionPage /> },
          { path: 'health', element: <BackupHealthPage /> },
          { path: 'storage-policy', element: <Navigate to="/backups" replace /> },
          { path: 'google-drive', element: <BackupGoogleDrivePage /> },
          { path: 'google-oauth-settings', element: <GoogleOAuthSettingsPage /> },
        ],
      },
      { path: 'shipping', element: <Navigate to="/shipping/companies" replace /> },
      { path: 'shipping/companies', element: <ShippingCompaniesPage /> },
      { path: 'shipping/fee-rates', element: <ShippingFeeRatePage /> },
      { path: 'shipping/catch-up', element: <ReleaseCatchUpPage /> },
      {
        path: 'settings',
        children: [
          { index: true, element: <Navigate to="/backups" replace /> },
          { path: 'order-currency', element: <OrderCurrencyPage /> },
          { path: 'backups', element: <Navigate to="/backups" replace /> },
          { path: 'backups/upload', element: <Navigate to="/backups" replace /> },
          { path: 'backups/restore', element: <Navigate to="/backups" replace /> },
          { path: 'backups/factory-reset', element: <Navigate to="/backups" replace /> },
          { path: 'backups/schedules', element: <Navigate to="/backups/schedules" replace /> },
          { path: 'backups/retention', element: <Navigate to="/backups/retention" replace /> },
          { path: 'backups/health', element: <Navigate to="/backups/health" replace /> },
          { path: 'backups/storage-policy', element: <Navigate to="/backups" replace /> },
          { path: 'backups/google-drive', element: <Navigate to="/backups/google-drive" replace /> },
          { path: '*', element: <Navigate to="/backups" replace /> },
        ],
      },
      { path: '*', element: <RoleHomeRedirect /> },
    ],
  },
]);
