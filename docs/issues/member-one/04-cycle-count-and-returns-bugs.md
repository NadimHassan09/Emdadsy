# Fix errors on Cycle Count and Returns screens

| | |
|---|---|
| Owner | Member 1 |
| Priority (from the PDF) | 1 |
| PDF source | Row 5 |
| Why this owner | The errors are not listed; finding them requires knowing how these screens should behave. |

## Client's wording (Arabic)

> إصلاح نوافذ الجرد والمرتجعات: معالجة الأخطاء البرمجية في شاشة الجرد الدوري (Cycle Count) وشاشة المرتجعات العادية (Returns).

## Requirement

Fix the programming errors on the Cycle Count screens and the normal Returns screens.

## What the code does today

- Cycle count pages: `frontend/src/pages/cycle-count/` (list, detail, execute, my tasks); API in `backend/src/modules/cycle-count/`.
- Normal returns pages: `frontend/src/pages/returns/` (routes `/returns...`); API in `backend/src/modules/returns/`. Online (OMS) returns are separate.
- **The PDF names no specific error, and none was reproduced during this analysis.**

## What to do

- Ask the client for the failing steps or screenshots.
- Reproduce on staging with `QA-` data, fix, add a test for each bug.

## Files

- `frontend/src/pages/cycle-count/`, `frontend/src/pages/returns/`, `backend/src/modules/cycle-count/`, `backend/src/modules/returns/`

## Done when

- Each reported error is reproduced, fixed and covered by a test.

## Merge order and conflicts

- Do before or together with issue 05, which uses the same returns service.

## Questions to settle before coding

- What exactly fails, on which screen, with which user?

## Status

Implemented on branch `fix/m1-04-cycle-count-and-returns-bugs` (pending user review & PR to `develop`).

### Decisions & Scope Agreed With Owner
1. **Cycle Count (`/cycle-count`)**:
   - **Aleppo-time automatic schedules (`UTC+3`, `توقيت حلب`)**: Supports flexible intervals (`1..365` days) + scheduled run time (`HH:MM`, Aleppo time), optional **per-product schedule overrides** (e.g., Product X every 3 days at 16:00), and a **built-in default schedule (every 30 days at 09:00 Aleppo time)** initialized with a future `nextRunAt` for any stocked `(company, warehouse)` lacking a custom schedule.
   - **Same-day firing & per-minute scheduler**: Creating or updating a schedule whose Aleppo time has not yet passed today schedules it for **today** (instead of pushing to tomorrow). The scheduler cron runs every minute (`* * * * *`), creates due cycle count sessions, and dispatches idempotent in-app notifications (`cycle_count_due`) with topbar & notifications-page deep links straight to `/cycle-count/:id`.
   - **Visible on `Product schedule` tab**: Saved per-product schedules (with Aleppo frequency, Next Run, Last Run, status, remove action, and live Aleppo clock) and warehouse schedules render directly on the `Product schedule` tab alongside completed product count history.
   - **Streamlined employee workflow & multi-shelf lot granularity**:
     - Every cycle count explicitly breaks stock down per `(Product, Lot, Location/Shelf)` so a lot split across multiple shelves creates distinct editable lines grouped by lot.
     - Admin assigns an employee (at creation or on the detail page) → auto-starts the session (`in_progress`) and notifies the employee (`cycle_count_assigned`); clicking the notification auto-redirects `wh_operator` directly to `/cycle-count/:id/execute`.
     - Actual quantities remain **freely editable** (`Save qty` / `Update qty`) as many times as needed while the session is open (`scheduled | in_progress`) — never locked after first save.
     - **One-step Confirm & update stock** (`POST /cycle-count/counts/:id/confirm` & `POST /cycle-count/execution/tasks/:id/confirm`): automatically resolves variances, posts a `StockAdjustment` updating `current_stock` per exact `(Product, Lot, Location)` (writing `adjustment_positive` / `adjustment_negative` with `referenceType: cycle_count`), locks the cycle count as `completed`, and updates product history.
2. **Inventory Product Detail — Unified `Stock Movement` Tab (`حركة المخزون`)**:
   - Removed the duplicate separate `movement` tab and renamed the `Logs` tab to **Stock Movement** (`حركة المخزون`, keeping legacy `?tab=logs` / `?tab=movement` aliases).
   - Moved the **`Stock over time` (`StockLevelChart`)** graph directly into the top of the `Stock Movement` tab.
   - Promoted **`Adjustment`** (`adjustment_positive` / `adjustment_negative`) into `PRIMARY_LEDGER_MOVEMENTS` (with `putaway` accurately mapped to `transfer`, never `adjustment`) and added **`OMS`** (`طلب OMS`) differentiation via `LEFT JOIN oms_orders` so standalone **Outbound** orders and **OMS** orders are clearly distinguished and filterable on both the product Stock Movement tab and the global Inventory Ledger.
3. **Outbound Order Returns (`/returns`) — Renamed & Strictly Isolated from OMS**:
   - Renamed across sidebar navigation, section sub-nav, RBAC label, and all `/returns` pages from **Returns** (`المرتجعات`) to **Outbound Order Returns** (`مرتجعات أوامر الصادر`).
   - Strictly scoped to standalone (non-OMS) outbound orders: OMS-linked outbound orders never appear in the `/returns` list (`source=outbound`) or the eligible-outbounds creation dropdown (`GET /return-orders/eligible-outbounds`), and public API calls (`POST /return-orders`, `GET /return-orders/outbound-quota/:outboundId`) targeting an OMS-linked outbound are rejected with `400 BadRequest`.
   - Internal `OmsReturnsService` continues working unchanged via an internal-only option `{ allowOmsLinkedOutbound: true }` on `ReturnsService.create()`.

### Root Causes Fixed
- **Broken admin screens for global roles (`super_admin`, `wh_manager`, `finance`, `inventory_controller`)**: `/auth/me` returns `tenantCompanyId: null` for global roles, and `CycleCountListPage.tsx` / `ReturnsListPage.tsx` previously gated fetching, loading, and create buttons on `!!companyId`, causing `/cycle-count` to stay blank and `/returns` to spin indefinitely with creation disabled.
- **Cycle count schedule misfiring & missing Product schedule visibility**: Fixed `computeNextScheduledRunAt` (no longer skips today when today's Aleppo time is still ahead), changed cron from `*/15 * * * *` to `* * * * *`, stopped `ensureDefaultSchedulesForStockedPairs` from setting `nextRunAt: null` (which immediately fired full-warehouse counts on boot and blocked per-product schedules), wired `CycleCountApi.listProductSchedules` into the `Product schedule` tab, and fixed missing `cycle_count` deep-linking in topbar `notificationsService.ts`.
- **Cycle count rigid locking & multi-step admin review bottleneck**: Removed the `status: 'pending'` edit lock in `CycleCountLineMutationService.countLine`, added `CycleCountVarianceService.autoApproveAndPostAll` + `confirmAndComplete`, and redesigned `CycleCountExecutePage` & `CycleCountDetailPage` around inline unlocked multi-shelf editing and one-step confirmation.
- **Outbound return concurrency, quota, UOM & lot-tracking bugs**: Wrapped outbound return creation + quota check in a single `$transaction` under `FOR UPDATE` lock; fixed cross-bucket quota accounting between outbound-line-linked and product-only returns; enforced discrete-UOM positive-integer quantities on `receiveLine`; added `inventory_ledger` (`outbound_pick`) fallback for lot resolution and restock location resolution; added conditional lot selector (`ProductsApi.listLots`) and client-switch state reset in `NewReturnModal`.
- **Inventory Stock Movement duplication & missing Adjustment/OMS categorization**: Unified product `Stock Movement` + `Logs` tabs, embedded `StockLevelChart`, added `oms_orders` join for `OMS` vs `Outbound` filtering, promoted `Adjustment` to primary movements, and fixed `putaway` display mapping (`transfer`, not `adjustment`).

### Schema, CI & Conflict-Free Boundaries
- **Additive migration only**: `backend/prisma/migrations/20270122120000_m1_04_cycle_count_schedules_flexible/migration.sql` (relaxes `cycle_count_schedules.interval_days` to `1..365`, adds `run_hour`/`run_minute`, creates `cycle_count_product_schedules`). Timestamped ahead of pending Finance M9/M10a/M7 worktree migrations (`20270125*`/`20270201*`).
- **Zero Finance overlap**: No Finance modules (`cod/`, `billing/`, `settlements/`, `finance/`), `docs/finance/**`, or active Finance worktrees were touched.
- **Member 2 constraint preserved**: Neither new Cycle Count modal imports `useDefaultWarehouseId`, keeping `frontend/src/lib/m2-01-warehouse-filter.unit.spec.ts` green.
- **Tests wired into CI (additive-only)**:
  - Backend unit: `backend/src/modules/cycle-count/m1-04-cycle-count.unit.spec.ts`, `backend/src/modules/returns/m1-04-returns.unit.spec.ts`, `backend/src/modules/inventory/m1-04-inventory-movements.unit.spec.ts`.
  - Backend DB integration: `backend/src/integration-tests/m1-04-cycle-count-returns.integration.ts` (`npm run test:integration:m1-04`, wired into `.github/workflows/ci.yml` `backend-db` job).
  - Frontend unit (CI `frontend` job): `frontend/src/lib/m1-04-cycle-count-helpers.unit.spec.ts`, `frontend/src/lib/m1-04-returns-helpers.unit.spec.ts`, `frontend/src/lib/m1-04-ledger-display.unit.spec.ts`.
  - Playwright E2E (local-only, intentionally excluded from GitHub Actions CI `e2e-flows.sh`): `frontend/e2e/local/m1-04-cycle-count-and-returns.spec.ts`.
