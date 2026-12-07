# EMDAD system map (for the developer investigation report)

Purpose: this file is the only view of the system the assistant has when a super admin asks it to investigate a problem.
It lists pages, the API areas they call, the backend modules behind them, the main files and the decisions that must be respected.
The assistant never sees source code or the server. Update this file when routes or modules change (PR 3 reviews it).

How to read the page list: "route -> page file -> API areas". The API areas are the ones used by the page file and the API modules it imports, so a page may call only some of them. Several pages share one API client, so lists repeat.

## Layers (where a problem can live)

- Admin web app (React, `frontend/`): pages, forms, tables. Symptom: wrong screen, button missing, validation message, nothing happens.
- Backend API (NestJS, `backend/src/modules/<module>`): controller -> service -> Prisma/Postgres. Symptom: HTTP 4xx/5xx in the browser network list.
  - 400/422: the request failed validation or a business rule (look at the module's service and its DTOs).
  - 401: signed out or token expired (`auth` module). 403: role or tenant rule (`common/auth`: roles guard, fixed roles, money-hidden roles, company scope).
  - 404: the record is not in the user's company/warehouse scope or does not exist.
  - 409: a state rule (order already moved on, duplicate).
  - 5xx: a bug in our code, a database error, or a dependency that failed (a carrier, the AI provider, the PDF renderer).
- Carriers (Babel, Sila, others; `backend/src/modules/shipping`): create-shipment, status polling and webhooks. If the error text names the carrier, or the HTTP status is 502/503/504 on `/shipping/...` or `/oms/orders/:id/carrier...`, the cause is usually the carrier, not our code. Carrier status changes arrive by webhook only (D-023).
- Server/infrastructure: Docker containers (api, admin web, client web, Postgres), disk, memory, backups (`backups` module). Symptoms: many unrelated pages failing at once, timeouts on every request, 502 from the proxy, `/ops` health failing.

## Decisions that must be respected by any fix

- D-124: build for future data; old billing/money pages are hidden; money questions point to Settlements only. Old data is converted later, never edited by hand.
- D-125: Settlements are on by default everywhere.
- D-131 / D-133: no price, product or quantity edits after an order leaves the warehouse; client re-edit only before that, with COD recalculated.
- D-132 / D-136: fixed read-only roles (oms_readonly, wms_readonly, viewer) never write; money-hidden roles (oms_readonly, wms_readonly, inventory_controller) never receive money fields or money exports; the API filters this, not only the UI.
- D-007 / D-019: finance levels; operators may view COD and switch Pending <-> Available, nothing else.
- D-005: fulfillment fee formula; a started weight or unit step is charged in full.
- D-021: carrier costs may be SYP or USD (never added together); every client-facing amount is USD.
- D-023: carrier updates come by webhook only; the exchange rate for SYP costs is entered manually.
- D-126: who may revert a delivery, and when. D-127: shipment movement log versus status. D-128 / D-135: contact failures notify staff and never change an order status.
- D-129 / D-134: one-click return and partial return receipt (damaged remainder).
- Tenant rule: each company's data stays separate (company scope plus Postgres row-level security). A fix must never widen it.
- Tests first: a fix needs a failing test, never removes or weakens an existing test; migrations are additive; no production or staging access.

## Workflows (order, status and money flow)

- Inbound: create -> confirm -> receive (task) -> putaway -> completed. Module `inbound` + `warehouse-workflow` tasks. Pages `/orders/inbound*`, `/tasks*`.
- Outbound: create -> reserve stock -> pick -> pack -> ship -> dispatch. Module `outbound` + `inventory` + `warehouse-workflow`. Pages `/orders/outbound*`.
- OMS (e-commerce) order: create -> warehouse -> shipped (Out for delivery) -> delivered / failed delivery (movement sub-stage) -> return. Module `oms` + `shipping`. Pages `/orders/oms*`, `/oms/*`.
- COD: collected by the carrier -> Pending -> Available -> settled. Module `cod`. Pages `/oms/cod*`. Client money is paid out only through Settlements (`/finance/settlements`, module `settlements`).
- Returns: OMS returns (`oms-returns`, `/oms/returns*`) and warehouse return orders (`returns`, `/returns*`).
- Inventory: `inventory` (stock, ledger), `adjustments`, `cycle-count`, `locations`, `warehouses`.
- Reports and AI: `ai-reports` (reports and chat), `ai-providers` (provider keys), `ai-assistant` (this assistant; read-only).

## Where common problems usually live

- "Cannot create shipment / waybill" -> `shipping` module, carrier connection, `/shipping/...`; check the carrier before our code.
- "Order stuck in a status" -> `oms` or `outbound` service state machine; shipment movement in `shipping` (webhook receiver `/shipping/webhooks`).
- "Stock does not match" -> `inventory` ledger and `current_stock`; reservations by outbound orders; cycle counts and adjustments.
- "Money value missing/hidden" -> expected for money-hidden roles (D-136). For others: `settlements`, `cod`, `shipping` fee rates (`/shipping/fee-rates`).
- "Report fails or is empty" -> `ai-reports` (allowlist, tenant scope, provider key in `/api-keys`).
- "Cannot sign in / 401" -> `auth` module, token expiry, Google sign-in settings (`/google-oauth-settings`).

## Backend modules (API prefix -> controller file)
- /api/adjustments (8 routes) -> modules/adjustments/adjustments.controller.ts
- /api/reports/providers (8 routes) -> modules/ai-providers/ai-providers.controller.ts
- /api/reports (17 routes) -> modules/ai-reports/ai-reports.controller.ts
- /api/audit-logs (5 routes) -> modules/audit-logs/audit-logs.controller.ts
- /api/auth (15 routes) -> modules/auth/auth.controller.ts
- /api/integrations/google-drive (5 routes) -> modules/backups/backup-drive.controller.ts
- /api/backups/manual-cooldown (2 routes) -> modules/backups/backup-manual-cooldown.controller.ts
- /api/backups/retention (6 routes) -> modules/backups/backup-retention.controller.ts
- /api/backups/schedules (5 routes) -> modules/backups/backup-schedules.controller.ts
- /api/backups/storage-policy (2 routes) -> modules/backups/backup-storage-policy.controller.ts
- /api/backups (13 routes) -> modules/backups/backups.controller.ts
- /api/billing (43 routes) -> modules/billing/billing.controller.ts
- /api/client/apis (7 routes) -> modules/client-portal/api-credentials/api-credentials.controller.ts
- /api/client/auth (15 routes) -> modules/client-portal/auth/client-auth.controller.ts
- /api/client/billing (6 routes) -> modules/client-portal/billing/client-billing.controller.ts
- /api/client/dashboard (1 routes) -> modules/client-portal/dashboard/client-dashboard.controller.ts
- /api/v1/inbound (3 routes) -> modules/client-portal/external-api/external-inbound.controller.ts
- /api/v1/oms (3 routes) -> modules/client-portal/external-api/external-oms.controller.ts
- /api/v1/outbound (3 routes) -> modules/client-portal/external-api/external-outbound.controller.ts
- /api/client/inbound-orders (9 routes) -> modules/client-portal/inbound/client-inbound-orders.controller.ts
- /api/client (3 routes) -> modules/client-portal/media/client-media.controller.ts
- /api/client/notifications (3 routes) -> modules/client-portal/notifications/client-notifications.controller.ts
- /api/client/oms/returns (4 routes) -> modules/client-portal/oms-returns/client-oms-returns.controller.ts
- /api/client/oms (20 routes) -> modules/client-portal/oms/client-oms-orders.controller.ts
- /api/client/outbound-orders (9 routes) -> modules/client-portal/outbound/client-outbound-orders.controller.ts
- /api/client/products (6 routes) -> modules/client-portal/products/client-products.controller.ts
- /api/client/returns (4 routes) -> modules/client-portal/returns/client-returns.controller.ts
- /api/client/sheets/google (5 routes) -> modules/client-portal/sheets/client-sheets-google.controller.ts
- /api/client/shipping (4 routes) -> modules/client-portal/shipping/client-shipping.controller.ts
- /api/client/stock (3 routes) -> modules/client-portal/stock/client-stock.controller.ts
- /api/client/webhooks (7 routes) -> modules/client-portal/webhooks/client-webhooks.controller.ts
- /api/cod (11 routes) -> modules/cod/cod.controller.ts
- /api/companies (13 routes) -> modules/companies/companies.controller.ts
- /api/cycle-count/execution (7 routes) -> modules/cycle-count/cycle-count-execution.controller.ts
- /api/cycle-count/variances (4 routes) -> modules/cycle-count/cycle-count-variance.controller.ts
- /api/cycle-count (22 routes) -> modules/cycle-count/cycle-count.controller.ts
- /api/dashboard (2 routes) -> modules/dashboard/dashboard.controller.ts
- /api/final-contracts (4 routes) -> modules/final-contracts/final-contracts.controller.ts
- /api/finance/eligibility (1 routes) -> modules/finance/eligibility/eligibility.controller.ts
- /api/finance/missing-values (3 routes) -> modules/finance/missing-values/missing-values.controller.ts
- /api/client/finances (6 routes) -> modules/financial/client-financial.controller.ts
- /api/finance (19 routes) -> modules/financial/financial.controller.ts
- /api/forms (5 routes) -> modules/forms/forms.controller.ts
- /api/inbound-orders (18 routes) -> modules/inbound/inbound.controller.ts
- /api/inventory (10 routes) -> modules/inventory/inventory.controller.ts
- /api/locations (8 routes) -> modules/locations/locations.controller.ts
- /api/notifications (3 routes) -> modules/notifications/notifications.controller.ts
- /api/ops (4 routes) -> modules/observability/observability.controller.ts
- /api/oms/returns (18 routes) -> modules/oms-returns/oms-returns.controller.ts
- /api/oms/batches (10 routes) -> modules/oms/oms-batch.controller.ts
- /api/oms (65 routes) -> modules/oms/oms.controller.ts
- /api/oms (3 routes) -> modules/oms/sales-channels/oms-webhooks.controller.ts
- /api/outbound-orders (30 routes) -> modules/outbound/outbound.controller.ts
- /api/products (11 routes) -> modules/products/products.controller.ts
- /api/realtime (2 routes) -> modules/realtime/realtime-version.controller.ts
- /api/reports (5 routes) -> modules/reports/reports.controller.ts
- /api/return-orders (13 routes) -> modules/returns/returns.controller.ts
- /api/settings (3 routes) -> modules/settings/settings.controller.ts
- /api/client/settlements (4 routes) -> modules/settlements/client-settlements.controller.ts
- /api/finance/features (18 routes) -> modules/settlements/settlements.controller.ts
- /api/oms/orders (3 routes) -> modules/shipping/carrier-events.controller.ts
- /api/shipping/fee-rates (7 routes) -> modules/shipping/shipping-fee.controller.ts
- /api/shipping/webhooks (1 routes) -> modules/shipping/shipping-webhook.controller.ts
- /api/shipping (30 routes) -> modules/shipping/shipping.controller.ts
- /api/users (12 routes) -> modules/users/users.controller.ts
- /api/analytics (1 routes) -> modules/warehouse-workflow/analytics-overview.controller.ts
- /api/tasks (18 routes) -> modules/warehouse-workflow/warehouse-tasks.controller.ts
- /api/workers (5 routes) -> modules/warehouse-workflow/workflow-workers.controller.ts
- /api/workflows (7 routes) -> modules/warehouse-workflow/workflow.controller.ts
- /api/warehouses (7 routes) -> modules/warehouses/warehouses.controller.ts
- /api/documents (10 routes) -> pdf/documents.controller.ts

## Admin pages (route -> page file -> API areas it calls)
- /login -> pages/LoginPage.tsx -> /auth/avatar, /auth/change-password, /auth/google/status, /auth/google/unlink, /auth/login, ...
- /dashboard/overview -> pages/DashboardOverviewPage.tsx -> /billing/capacity, /billing/charge-rules, /billing/companies, /billing/cycles, /billing/cycles/expiring-soon, ...
- /products -> pages/ProductsPage.tsx -> /companies, /products, /products/export, /products/next-sku
- /products/:sku -> pages/ProductDetailPage.tsx -> /products, /products/export, /products/next-sku
- /locations -> pages/LocationsPage.tsx -> /locations, /warehouses, /warehouses/next-code
- /locations/:warehouseId -> pages/WarehouseLocationsPage.tsx -> /inventory/availability, /inventory/internal-transfer, /inventory/ledger, /inventory/ledger/entry, /inventory/ledger/export, ...
- /warehouses -> pages/WarehousesPage.tsx -> /locations, /warehouses, /warehouses/next-code
- /inventory/ledger/line/:ledgerId/:createdAt -> pages/InventoryLedgerEntryPage.tsx -> /adjustments, /inbound-orders, /inbound-orders/export, /inbound-orders/export/columns, /inbound-orders/import, ...
- /inventory/ledger/:referenceType/:referenceId -> pages/InventoryLedgerReferencePage.tsx -> /inventory/availability, /inventory/internal-transfer, /inventory/ledger, /inventory/ledger/entry, /inventory/ledger/export, ...
- /inventory/ledger -> pages/InventoryLedgerPage.tsx -> /companies, /inventory/availability, /inventory/internal-transfer, /inventory/ledger, /inventory/ledger/entry, ...
- /inventory/product/:productId -> pages/InventoryProductDetailPage.tsx -> /inventory/availability, /inventory/internal-transfer, /inventory/ledger, /inventory/ledger/entry, /inventory/ledger/export, ...
- /inventory/stock -> pages/InventoryPage.tsx -> /companies, /inventory/availability, /inventory/internal-transfer, /inventory/ledger, /inventory/ledger/entry, ...
- /inventory/adjustments -> pages/AdjustmentsPage.tsx -> /adjustments, /companies, /inventory/adjustments, /products, /products/export, ...
- /inventory/adjustments/:id -> pages/AdjustmentDetailPage.tsx -> /adjustments, /inventory/adjustments
- /orders/inbound -> pages/InboundListPage.tsx -> /companies, /inbound-orders, /inbound-orders/export, /inbound-orders/export/columns, /inbound-orders/import, ...
- /orders/inbound/new -> pages/orders/InboundCreatePage.tsx -> /companies, /inbound-orders, /inbound-orders/export, /inbound-orders/export/columns, /inbound-orders/import, ...
- /orders/inbound/:id/edit -> pages/orders/InboundCreatePage.tsx -> /companies, /inbound-orders, /inbound-orders/export, /inbound-orders/export/columns, /inbound-orders/import, ...
- /orders/inbound/:id -> pages/InboundDetailPage.tsx -> /inbound-orders, /inbound-orders/export, /inbound-orders/export/columns, /inbound-orders/import, /inbound-orders/import/template, ...
- /orders/outbound -> pages/OutboundListPage.tsx -> /companies, /outbound-orders, /outbound-orders/bulk/complete-dispatch, /outbound-orders/bulk/complete-packing, /outbound-orders/bulk/complete-picking, ...
- /orders/outbound/new -> pages/orders/OutboundCreatePage.tsx -> /companies, /inventory/availability, /inventory/internal-transfer, /inventory/ledger, /inventory/ledger/entry, ...
- /orders/outbound/:id/edit -> pages/orders/OutboundCreatePage.tsx -> /companies, /inventory/availability, /inventory/internal-transfer, /inventory/ledger, /inventory/ledger/entry, ...
- /orders/outbound/:id -> pages/OutboundDetailPage.tsx -> /outbound-orders, /outbound-orders/bulk/complete-dispatch, /outbound-orders/bulk/complete-packing, /outbound-orders/bulk/complete-picking, /outbound-orders/bulk/complete-shipping-details, ...
- /orders/oms -> pages/OmsOrdersListPage.tsx -> /cod/by-order, /cod/lookup-by-scan, /cod/orders, /cod/records, /cod/records/export, ...
- /orders/oms/new -> pages/OmsOrderCreatePage.tsx -> /cod/by-order, /cod/lookup-by-scan, /cod/orders, /cod/records, /cod/records/export, ...
- /orders/oms/:id -> pages/OmsOrderDetailPage.tsx -> /auth/login, /auth/logout, /auth/refresh, /cod/by-order, /cod/lookup-by-scan, ...
- /orders/oms/:id/waybill -> pages/OmsWaybillPage.tsx -> /cod/by-order, /cod/lookup-by-scan, /cod/orders, /cod/records, /cod/records/export, ...
- /oms/dashboard -> pages/OmsDashboardPage.tsx -> /cod/by-order, /cod/lookup-by-scan, /cod/orders, /cod/records, /cod/records/export, ...
- /oms/batches -> pages/OmsBatchesPage.tsx -> /cod/by-order, /cod/lookup-by-scan, /cod/orders, /cod/records, /cod/records/export, ...
- /oms/batches/:id -> pages/OmsBatchDetailPage.tsx -> /cod/by-order, /cod/lookup-by-scan, /cod/orders, /cod/records, /cod/records/export, ...
- /oms/cod -> pages/OmsCodReturnsPages.tsx -> /cod/by-order, /cod/lookup-by-scan, /cod/orders, /cod/records, /cod/records/export, ...
- /oms/cod/:id -> pages/OmsCodDetailPage.tsx -> /cod/by-order, /cod/lookup-by-scan, /cod/orders, /cod/records, /cod/records/export, ...
- /oms/returns -> pages/OmsCodReturnsPages.tsx -> /cod/by-order, /cod/lookup-by-scan, /cod/orders, /cod/records, /cod/records/export, ...
- /oms/returns/:id/edit -> pages/oms/OmsReturnPlanEditPage.tsx -> /cod/by-order, /cod/lookup-by-scan, /cod/orders, /cod/records, /cod/records/export, ...
- /oms/returns/:id -> pages/OmsReturnDetailPage.tsx -> /cod/by-order, /cod/lookup-by-scan, /cod/orders, /cod/records, /cod/records/export, ...
- /oms/orders/:id -> pages/OmsOrderDetailPage.tsx -> /auth/login, /auth/logout, /auth/refresh, /cod/by-order, /cod/lookup-by-scan, ...
- /oms/orders/:id/waybill -> pages/OmsWaybillPage.tsx -> /cod/by-order, /cod/lookup-by-scan, /cod/orders, /cod/records, /cod/records/export, ...
- /contracts/grn -> pages/ContractsPage.tsx -> /companies, /documents, /documents/catalog, /documents/dn, /documents/grn, ...
- /contracts/dn -> pages/ContractsPage.tsx -> /companies, /documents, /documents/catalog, /documents/dn, /documents/grn, ...
- /contracts/final-contract -> pages/FinalContractPage.tsx -> /companies, /documents, /documents/catalog, /documents/dn, /documents/final-contract, ...
- /tasks -> pages/TasksListPage.tsx -> /tasks
- /tasks/:id/execute -> pages/TaskExecutePage.tsx -> /tasks
- /tasks/:id -> pages/TaskDetailPage.tsx -> /tasks
- /cycle-count -> pages/cycle-count/CycleCountListPage.tsx -> /companies, /cycle-count, /cycle-count/counts, /cycle-count/execution/tasks, /cycle-count/product-history, ...
- /cycle-count/my-tasks -> pages/cycle-count/CycleCountMyTasksPage.tsx -> /cycle-count, /cycle-count/counts, /cycle-count/execution/tasks, /cycle-count/product-history, /cycle-count/product-schedules, ...
- /cycle-count/:id/execute -> pages/cycle-count/CycleCountExecutePage.tsx -> /cycle-count, /cycle-count/counts, /cycle-count/execution/tasks, /cycle-count/my-tasks, /cycle-count/product-history, ...
- /cycle-count/:id -> pages/cycle-count/CycleCountDetailPage.tsx -> /cycle-count, /cycle-count/counts, /cycle-count/execution/tasks, /cycle-count/product-history, /cycle-count/product-schedules, ...
- /returns -> pages/returns/ReturnsListPage.tsx -> /companies, /return-orders, /return-orders/eligible-outbounds, /return-orders/outbound-quota
- /returns/:id/process -> pages/returns/ReturnProcessPage.tsx -> /return-orders, /return-orders/eligible-outbounds, /return-orders/outbound-quota
- /returns/:id -> pages/returns/ReturnDetailPage.tsx -> /return-orders, /return-orders/eligible-outbounds, /return-orders/outbound-quota
- /internal -> pages/InternalTransferPage.tsx -> /companies, /inventory/availability, /inventory/internal-transfer, /inventory/ledger, /inventory/ledger/entry, ...
- /api-keys -> pages/reports/AiApiKeysPage.tsx -> /reports/chat, /reports/chat/message, /reports/generate/builtin, /reports/generate/chat, /reports/generate/template, ...
- /clients -> pages/ClientsPage.tsx -> /clients, /companies
- /clients/:id -> pages/CompanyDetailPage.tsx -> /clients, /companies
- /forms -> pages/forms/FormsPage.tsx -> /forms, /forms/activity-types
- /finance/carrier-costs -> pages/finance/CarrierCostsPage.tsx -> /finance/accounts, /finance/carrier-costs, /finance/cod, /finance/eligibility, /finance/float/in-transit, ...
- /finance/needs-attention -> pages/finance/NeedsAttentionPage.tsx -> /companies, /finance/accounts, /finance/carrier-costs, /finance/cod, /finance/eligibility, ...
- /finance/settlements -> pages/finance/SettlementsPage.tsx -> /companies, /finance/features, /finance/settlements, /finance/settlements/dashboard
- /finance/settlements/dashboard -> pages/finance/FinanceDashboardPage.tsx -> /companies, /finance/features, /finance/settlements, /finance/settlements/dashboard, /oms/cod
- /finance/settlements/:id/print -> pages/finance/SettlementPrintPage.tsx -> /finance/features, /finance/settlements, /finance/settlements/dashboard
- /finance/settlements/:id -> pages/finance/SettlementDetailPage.tsx -> /finance/features, /finance/needs-attention, /finance/settlements, /finance/settlements/dashboard
- /finance/eligibility -> pages/finance/EligibleItemsPage.tsx -> /companies, /finance/accounts, /finance/carrier-costs, /finance/cod, /finance/eligibility, ...
- /billing/plans -> pages/billing/BillingPlansPage.tsx -> /billing/capacity, /billing/charge-rules, /billing/companies, /billing/cycles, /billing/cycles/expiring-soon, ...
- /billing/plans/:clientId/edit -> pages/billing/BillingPlanEditPage.tsx -> /billing/capacity, /billing/charge-rules, /billing/companies, /billing/cycles, /billing/cycles/expiring-soon, ...
- /billing/plans/:clientId -> pages/billing/BillingPlanDetailPage.tsx -> /billing/capacity, /billing/charge-rules, /billing/companies, /billing/cycles, /billing/cycles/expiring-soon, ...
- /users/warehouse_users -> pages/UsersPage.tsx -> /companies, /users, /users/client_users, /users/custom-roles, /users/warehouse_users
- /users/warehouse_users/:id -> pages/UserDetailPage.tsx -> /users, /users/client_users, /users/custom-roles, /users/warehouse_users
- /users/client_users -> pages/UsersPage.tsx -> /companies, /users, /users/client_users, /users/custom-roles, /users/warehouse_users
- /users/client_users/:id -> pages/UserDetailPage.tsx -> /users, /users/client_users, /users/custom-roles, /users/warehouse_users
- /audit-logs -> pages/AuditLogsPage.tsx -> /audit-logs, /audit-logs/export, /audit-logs/policy, /companies
- /notifications -> modules/notifications/NotificationsPage.tsx -> /notifications, /notifications/read-all
- /profile -> pages/ProfilePage.tsx -> /auth/avatar, /auth/change-password, /auth/google/status, /auth/google/unlink, /auth/login, ...
- /schedules -> pages/settings/BackupSchedulesPage.tsx -> /backups, /backups/factory-reset, /backups/health, /backups/health/evaluate-alerts, /backups/manual-cooldown, ...
- /retention -> pages/settings/BackupRetentionPage.tsx -> /backups, /backups/factory-reset, /backups/health, /backups/health/evaluate-alerts, /backups/manual-cooldown, ...
- /health -> pages/settings/BackupHealthPage.tsx -> /backups, /backups/factory-reset, /backups/google-drive, /backups/health, /backups/health/evaluate-alerts, ...
- /google-drive -> pages/settings/BackupGoogleDrivePage.tsx -> /backups, /backups/factory-reset, /backups/health, /backups/health/evaluate-alerts, /backups/manual-cooldown, ...
- /google-oauth-settings -> pages/settings/GoogleOAuthSettingsPage.tsx -> /backups, /settings/google-oauth, /settings/google-oauth/test
- /shipping/companies -> pages/shipping/ShippingCompaniesPage.tsx -> /shipping/address/resolve-from-names, /shipping/address/resolve-from-pin, /shipping/babel/geo/areas, /shipping/babel/geo/cities, /shipping/bulk/jobs, ...
- /shipping/fee-rates -> pages/shipping/ShippingFeeRatePage.tsx -> /auth/login, /auth/logout, /auth/refresh, /companies, /shipping/companies, ...

