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
- D-160 / D-184: orders, COD, settlement lines and carrier costs are in USD or in new lira (stored SYP_NEW, shown SYP); two currencies are never added together. A plain SYP on an old order means it was saved before the change. The fees of a SYP order become SYP at the rate of its settlement.
- D-182: on SYP orders only a super admin sees dollar prices, carrier cost and profit; the API filters this.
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
- /api/assistant (4 routes: send message, list sessions, read a session, confirm a report) -> modules/ai-assistant/ai-assistant.controller.ts
- /api/reports (17 routes) -> modules/ai-reports/ai-reports.controller.ts
- /api/audit-logs (5 routes) -> modules/audit-logs/audit-logs.controller.ts
- /api/auth (15 routes) -> modules/auth/auth.controller.ts
- /api/integrations/google-drive (5 routes) -> modules/backups/backup-drive.controller.ts
- /api/backups/manual-cooldown (2 routes) -> modules/backups/backup-manual-cooldown.controller.ts
- /api/backups/retention (6 routes) -> modules/backups/backup-retention.controller.ts
- /api/backups/schedules (5 routes) -> modules/backups/backup-schedules.controller.ts
- /api/backups/storage-policy (2 routes) -> modules/backups/backup-storage-policy.controller.ts
- /api/backups (13 routes) -> modules/backups/backups.controller.ts
- /api/billing (43 routes; old invoice and balance system, hidden pages, D-121/D-124; billing plans are still read by the fee logic) -> modules/billing/billing.controller.ts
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
- /api/cod (13 routes) -> modules/cod/cod.controller.ts
- /api/companies (13 routes) -> modules/companies/companies.controller.ts
- /api/cycle-count/execution (7 routes) -> modules/cycle-count/cycle-count-execution.controller.ts
- /api/cycle-count/variances (4 routes) -> modules/cycle-count/cycle-count-variance.controller.ts
- /api/cycle-count (22 routes) -> modules/cycle-count/cycle-count.controller.ts
- /api/dashboard (2 routes) -> modules/dashboard/dashboard.controller.ts
- /api/final-contracts (4 routes) -> modules/final-contracts/final-contracts.controller.ts
- /api/finance/eligibility (1 routes) -> modules/finance/eligibility/eligibility.controller.ts
- /api/finance/missing-values (3 routes) -> modules/finance/missing-values/missing-values.controller.ts
- /api/client/finances (6 routes) -> modules/financial/client-financial.controller.ts
- /api/finance (19 routes; old ledger, accounts, payouts, float: hidden pages D-121; also carrier-costs, accounts) -> modules/financial/financial.controller.ts
- /api/forms (5 routes) -> modules/forms/forms.controller.ts
- /api/inbound-orders (18 routes) -> modules/inbound/inbound.controller.ts
- /api/inventory (10 routes) -> modules/inventory/inventory.controller.ts
- /api/locations (8 routes) -> modules/locations/locations.controller.ts
- /api/notifications (3 routes) -> modules/notifications/notifications.controller.ts
- /api/ops (4 routes) -> modules/observability/observability.controller.ts
- /api/oms/returns (19 routes) -> modules/oms-returns/oms-returns.controller.ts
- /api/oms/batches (10 routes) -> modules/oms/oms-batch.controller.ts
- /api/oms (65 routes) -> modules/oms/oms.controller.ts
- /api/oms (3 routes) -> modules/oms/sales-channels/oms-webhooks.controller.ts
- /api/outbound-orders (30 routes) -> modules/outbound/outbound.controller.ts
- /api/products (11 routes) -> modules/products/products.controller.ts
- /api/realtime (2 routes) -> modules/realtime/realtime-version.controller.ts
- /api/reports (5 routes) -> modules/reports/reports.controller.ts
- /api/return-orders (13 routes) -> modules/returns/returns.controller.ts
- /api/settings (3 routes) -> modules/settings/settings.controller.ts
- /api/client/settlements (3 routes) and /api/client/finance-features (1 route, the go-live switch the client menu reads) -> modules/settlements/client-settlements.controller.ts
- /api/finance/features (1 route) and /api/finance/settlements (17 routes, drafts, lines, issue, settle, cancel, export, dashboard) -> modules/settlements/settlements.controller.ts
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

## Admin menu (who sees what)

Source of truth: `frontend/src/lib/rbac.ts` (menu and route guard) and `backend/src/common/auth/fixed-roles.ts` (API side). The sidebar shows only entries the role may open.

- Everyone with an internal role: Dashboard, Notifications, Profile.
- WMS group: Inbound, Outbound, Inventory, Tasks, Cycle count, Outbound Order Returns, Products, Locations, Warehouses. OMS group: OMS Dashboard, OMS Orders, Batches, COD, OMS Returns.
- Admin-only (super_admin, wh_manager): Clients, Forms, Users, Backups, Shipping Companies, Shipping Fee Rates (the page itself opens for super_admin only).
- Finance-level: Settlements, Carrier Costs (finance read roles); Needs attention (finance write roles). The Settlements entries show only while the settlements switch is on (it is on by default, D-125). The old Finance overview entry goes away with it (D-121).
- Reports (AI Reports) for the operational roles; API keys tab for super_admin.
- oms_readonly sees only the OMS area; wms_readonly only the WMS area; both never see money and never write (D-132, D-136).

## Admin pages (route -> page file -> API areas the page calls directly)

Corrected in PR 3: the earlier list repeated every API of a shared client on every page. Each row now lists the API areas the page file itself uses (through `frontend/src/api/*`).

- /login -> pages/LoginPage.tsx -> /auth
- /profile -> pages/ProfilePage.tsx -> /auth
- /dashboard/overview -> pages/DashboardOverviewPage.tsx -> /dashboard, /companies, /inventory (the old /billing capacity calls may still be read)
- /products, /products/:sku -> pages/ProductsPage.tsx, pages/ProductDetailPage.tsx -> /products, /companies
- /locations, /locations/:warehouseId, /warehouses -> pages/LocationsPage.tsx, pages/WarehouseLocationsPage.tsx, pages/WarehousesPage.tsx -> /locations, /warehouses, /inventory
- /inventory/stock, /inventory/product/:productId, /inventory/ledger*, /internal -> pages/InventoryPage.tsx, InventoryProductDetailPage.tsx, InventoryLedgerPage.tsx, InternalTransferPage.tsx -> /inventory, /companies, /locations, /products
- /inventory/adjustments, /inventory/adjustments/:id -> pages/AdjustmentsPage.tsx, AdjustmentDetailPage.tsx -> /adjustments, /products, /companies
- /orders/inbound, /orders/inbound/new, /orders/inbound/:id(/edit) -> pages/InboundListPage.tsx, pages/orders/InboundCreatePage.tsx, InboundDetailPage.tsx -> /inbound-orders, /companies, /products, /locations, /tasks
- /orders/outbound, /orders/outbound/new, /orders/outbound/:id(/edit) -> pages/OutboundListPage.tsx, pages/orders/OutboundCreatePage.tsx, OutboundDetailPage.tsx -> /outbound-orders (bulk stage endpoints), /companies, /inventory, /shipping (carrier shipment)
- /orders/oms -> pages/OmsOrdersListPage.tsx -> /oms (orders, bulk actions, export, import), /oms/returns (bulk confirm), /outbound-orders, /companies, /shipping (waybills)
- /orders/oms/new -> pages/OmsOrderCreatePage.tsx -> /oms, /companies, /inventory, /products
- /orders/oms/:id and /oms/orders/:id (same page) -> pages/OmsOrderDetailPage.tsx -> /oms (order actions, cancel, revert, edit), /oms/orders/:id/carrier-events and /shipping (movement log, carrier), /cod (COD record of the order), /oms/returns (arrange return, receipt)
- /orders/oms/:id/waybill and /oms/orders/:id/waybill -> pages/OmsWaybillPage.tsx -> /oms (waybill data)
- /oms/dashboard -> pages/OmsDashboardPage.tsx -> /oms (dashboard summary), /companies
- /oms/batches, /oms/batches/:id -> pages/OmsBatchesPage.tsx, OmsBatchDetailPage.tsx -> /oms/batches, /outbound-orders
- /oms/cod, /oms/cod/:id -> pages/OmsCodReturnsPages.tsx, OmsCodDetailPage.tsx -> /cod (records, status counts, switch Pending/Available, export), /companies
- /oms/returns, /oms/returns/:id, /oms/returns/:id/edit -> pages/OmsCodReturnsPages.tsx, OmsReturnDetailPage.tsx, pages/oms/OmsReturnPlanEditPage.tsx -> /oms/returns
- /reports/oms/cod, /reports/oms/returns, /reports/cod-report, /reports/returns-report -> redirects to /oms/cod and /oms/returns
- /returns, /returns/:id, /returns/:id/process -> pages/returns/* -> /return-orders, /companies
- /tasks, /tasks/:id, /tasks/:id/execute -> pages/TasksListPage.tsx, TaskDetailPage.tsx, TaskExecutePage.tsx -> /tasks
- /cycle-count, /cycle-count/my-tasks, /cycle-count/:id, /cycle-count/:id/execute -> pages/cycle-count/* -> /cycle-count (including /execution and /variances), /companies
- /contracts/grn, /contracts/dn, /contracts/final-contract -> pages/ContractsPage.tsx, FinalContractPage.tsx -> /documents, /final-contracts, /companies
- /reports -> pages/reports/AiReportsPage.tsx (with ReportsLayout) -> /reports (built-in reports, templates, chat, runs) and /reports/providers
- /reports/api-keys -> pages/reports/AiApiKeysPage.tsx -> /reports/providers (super_admin)
- /clients, /clients/:id -> pages/ClientsPage.tsx, CompanyDetailPage.tsx -> /companies
- /forms -> pages/forms/FormsPage.tsx -> /forms
- /finance/settlements -> pages/finance/SettlementsPage.tsx -> /finance/settlements, /finance/features, /companies
- /finance/settlements/dashboard -> pages/finance/FinanceDashboardPage.tsx -> /finance/settlements (dashboard), /companies
- /finance/settlements/:id, /finance/settlements/:id/print -> pages/finance/SettlementDetailPage.tsx, SettlementPrintPage.tsx -> /finance/settlements
- /finance/eligibility -> pages/finance/EligibleItemsPage.tsx -> /finance/eligibility, /companies
- /finance/needs-attention -> pages/finance/NeedsAttentionPage.tsx -> /finance/missing-values, /companies
- /finance/carrier-costs -> pages/finance/CarrierCostsPage.tsx -> /finance (carrier costs)
- Old money pages, hidden behind the legacy-money switch (D-121, D-124; never send users there): /finance/overview, /finance/accounts, /finance/transactions, /finance/cod, /finance/payouts, /finance/float, /finance/policies, /billing/dashboard, /billing/invoices*, /billing/charge-rules. /billing/plans* (billing plan per client) is still routed and is not a money-balance page.
- /users/warehouse_users, /users/client_users (and /:id) -> pages/UsersPage.tsx, UserDetailPage.tsx -> /users, /companies. /users/custom-roles redirects to warehouse users (custom roles page hidden, D-132).
- /audit-logs -> pages/AuditLogsPage.tsx -> /audit-logs, /companies
- /notifications -> modules/notifications/NotificationsPage.tsx -> /notifications
- /backups (with /backups/schedules, /backups/retention, /backups/health, /backups/google-drive, /backups/google-oauth-settings) -> pages/settings/Backup*.tsx, GoogleOAuthSettingsPage.tsx -> /backups, /integrations/google-drive, /settings
- /shipping/companies -> pages/shipping/ShippingCompaniesPage.tsx -> /shipping (carriers, webhook switch, geo, bulk jobs)
- /shipping/fee-rates -> pages/shipping/ShippingFeeRatePage.tsx -> /shipping/fee-rates, /companies (super_admin only)

## Client portal pages (client-frontend/src/App.tsx -> API areas)

- /dashboard -> /client/dashboard
- /ecommerce-orders, /ecommerce-orders/new, /ecommerce-orders/:id(/edit) -> /client/oms
- /ecommerce-orders/returns* -> /client/oms/returns
- /my-profits (menu name Cash on delivery; /cod-reports redirects here) -> /client/oms (COD report)
- /settlements, /settlements/:id(/print) -> /client/settlements; the menu entry follows /client/finance-features
- /inbound-orders*, /outbound-orders*, /outbound-orders/returns*, /products*, /notifications, /profile, /apis, /sheets -> /client/inbound-orders, /client/outbound-orders, /client/returns, /client/products, /client/notifications, /client/auth, /client/apis, /client/sheets/google
- /finances, /billing, /invoices -> old money pages (hidden when settlements are live, D-121)
