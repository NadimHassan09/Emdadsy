# Milestone 1: test harness, finance permissions, COD status rule

First implementation milestone (D-017). Leaves, bottom-up: **FIN-0007** (finance database suite in
CI) and **FIN-0008** (tree check in CI), then **FIN-0002** (finance permissions, D-007), then
**FIN-0043** (staff switch only Pending <-> Available; no manual Paid Out; R-011, R-017).

Status: **approved by the owner (2026-12-02)**; implemented locally 2026-12-02 (see PROGRESS-LOG.md).
Added by the owner's items of 2026-12-02: **FIN-0210** (admin COD cards), **FIN-0052** (client COD only
from COD records), **FIN-0143** (client COD page read only, already true), the COD part of **FIN-0003**.

Rules for every leaf (METHODOLOGY.md): tests written first and seen failing; smallest change; every
test name starts with the node ID; all suites, type checks and builds run; nothing committed until the
owner asks; PRs target `develop`.

Local runs use the **demo** database only (`emdad-demo`, `wms_db`); the historical database is never
touched. The finance suite creates its own rows and removes them at the end.

---

## FIN-0007 Finance database suite in CI

**Change.** New suite `backend/src/integration-tests/finance/finance.integration.ts` in the style of
the existing suites (plain `ts-node` script, real services against the seeded database, `node:assert`),
npm script `test:integration:finance`, and one step in the `backend-db` job of `ci.yml`
(`if: ${{ !cancelled() }}`, like the other suites). Shared fixture helpers: a test company, a product
with weight, a delivered COD OMS order with its COD record, and cleanup.

**Acceptance.**
- `npm run test:integration:finance` passes locally (demo database) and in the `backend-db` job.
- The suite leaves no rows behind (count before = count after for the tables it writes).
- The tree validator accepts tests that point at this suite (`gate: backend-db`,
  `script: test:integration:finance`).

**Tests (backend-db).**
- `FIN-0007 harness connects to the seeded database`
- `FIN-0007 fixture creates a delivered COD order with a COD record and removes it`

## FIN-0008 Tree check in CI

**Change.** One CI step (in the `backend` job or a small job inside the "CI result" gate) running
`node --test docs/finance/tools` and `node docs/finance/tools/tree.mjs check`.

**Acceptance.** CI fails when `problem-tree.json` and `generated/` disagree, when the tree is invalid,
or when a tool self-test fails.

**Tests.** The existing 15 tool self-tests; a deliberate stale-file check run once locally.

## FIN-0002 Finance permissions enforced by the backend (D-007)

**Change.**
- One role rule in `backend/src/common/auth/rbac-policy.ts`: finance **write** = super_admin,
  wh_manager, finance; finance **read** = those plus viewer; **COD status** (read COD records, switch
  Pending <-> Available, single, bulk, scan) also for `wh_operator` (D-019); `inventory_controller` and
  everyone else refused.
- Applied to every COD route in `backend/src/modules/cod/cod.controller.ts` (list, detail, by-order,
  exports, lookup-by-scan = read; status, status-by-scan, adjustments, retry = write) and to billing plan
  routes (`GET plans*` = read; `POST plans`, `PATCH plans/:id`, `POST plans/:id/renew` = write, now
  including `finance`).
- Delegated technical decision: the same check also runs inside the COD service methods that change
  data (`setStatus`, `setStatusByScan`, `addManualAdjustment`), so every caller (single, bulk, scan,
  future jobs) is covered, not only the HTTP route.
- Admin UI: the COD navigation entry and actions follow the same roles (`frontend/src/lib/rbac.ts`), so
  a refused role never sees a page that fails.
- Not in scope: routes being retired by D-001 (cycle and on-demand invoices, charge rules, ledger,
  payouts); they are switched off in FIN-0171..FIN-0175, not re-permissioned.

**Acceptance.**
- For each of the 8 roles, each COD and plan route returns the expected allow / 403 (client tokens:
  401 as today).
- A refused COD write leaves the record unchanged.
- The admin COD page and menu are hidden for refused roles.

**Tests.**
- backend (unit): `FIN-0002 finance write allowed only for super_admin, wh_manager, finance`;
  `FIN-0002 finance read allowed also for viewer`; `FIN-0002 wh_operator may read COD and switch
  Pending and Available but not adjust, retry or touch plans`; `FIN-0002 inventory_controller has no
  finance access`; `FIN-0002 every COD route declares its finance
  access level` (checks the guard metadata of every handler, so a new route cannot be added
  unguarded); `FIN-0002 plan write routes allow finance`.
- backend-db: `FIN-0002 a refused role cannot change a COD record (row unchanged)`.
- frontend (unit): `FIN-0002 COD menu and page roles match the backend rule`.
- Regression: `rbac-policy.unit.spec.ts`, `finance-access.guard.unit.spec.ts`,
  `internal-admin.guard.unit.spec.ts`, `read-only-role.guard.unit.spec.ts`, full backend unit suite.

## FIN-0043 Staff switch only Pending <-> Available; no manual Paid Out

**Change.**
- One transition rule for staff: only `pending -> available` and `available -> pending`, only while
  the COD record is active (pending or available). Any staff request for `paid_out` or `returned`, or
  any change to a record that is `paid_out` (legacy, read-only) or `returned` (system), is refused.
  Same rule for single, bulk (the UI calls single per row) and scan.
- `UpdateCodStatusDto` and `SetCodStatusByScanDto` accept only `pending` and `available`.
- Admin UI (`OmsCodDetailPage.tsx`, bulk "Set selected" in `OmsCodReturnsPages.tsx`): only Pending
  and Available are offered; Paid out / Returned show as read-only badges; Pending -> Available asks
  for confirmation (single and bulk); the scan review keeps its existing confirm step.
- Later leaves, not here: the system-written `settled` status (FIN-0105, D-010) and the
  Draft / Issued settlement check (FIN-0106, D-011) are added when settlements exist.

**Acceptance.**
- Pending <-> Available works both ways and writes one `cod.status_changed` event each time.
- `paid_out` / `returned` are refused on every path (single, bulk, scan, API) with a clear message; the
  record is unchanged.
- A `paid_out` or `returned` record cannot be moved by staff.
- The admin pages never offer Paid out or Returned and show the confirmation dialog.

**Tests.**
- backend (unit): `FIN-0043 pending to available allowed`; `FIN-0043 available to pending allowed`;
  `FIN-0043 paid_out is never a staff target`; `FIN-0043 returned is never a staff target`;
  `FIN-0043 a paid_out or returned record cannot be changed by staff`; `FIN-0043 DTOs accept only
  pending and available`.
- backend-db: `FIN-0043 setStatus to available then pending writes two status events`;
  `FIN-0043 paid_out refused and record unchanged`; `FIN-0043 scan path refuses returned`.
- frontend (unit): `FIN-0043 detail page offers only Pending and Available`; `FIN-0043 pending to
  available asks for confirmation`; `FIN-0043 bulk status offers only Pending and Available`.
- Regression: `cod-records.service.unit.spec.ts`, `cod-returned-lifecycle.unit.spec.ts`,
  `m2-09-cod-scan.unit.spec.ts` (cases that set `paid_out` / `returned` by hand will be updated to the
  new rule and listed in the progress log), COD export tests, full backend and admin unit suites, all
  existing database suites.

---

## FIN-0210 Admin COD status cards show real counts

**Change.** `GET /cod/records/status-counts` (same filters as the list, status filter ignored, `cod-read`);
the admin COD page shows each card's count; "All statuses" is the sum.
**Tests.** unit `FIN-0210 counts ignore the status filter but keep the other filters`, `FIN-0210 every
status has a count and all equals their sum`; backend-db `FIN-0210 status counts match the database
and ignore the status filter`.

## FIN-0052 / FIN-0003 (COD) Client COD only from COD records

**Change.** The client COD report (page, dashboard tiles, export) is built only from COD records; the
fallback that listed COD orders without a record (undelivered or historical) is removed. Rows are built
from an explicit allow-list (no carrier cost or internal fields).
**Tests.** backend-db `FIN-0052 client COD report lists only orders with a COD record` (also checks the
row keys for FIN-0003).

## FIN-0143 Client COD page read only
Already true on `develop` (only export buttons and order links); no change.

## Delegated decisions (D-024)
- Plan read routes (`GET /billing/plans*`) keep today's access; plans are redesigned in M8.
- The Pending -> Available confirmation is a browser confirm dialog (same pattern as the billing pages).
- Operators see the COD page and switch Pending / Available; viewers see it read only; the order page
  hides COD for inventory controllers and "Retry COD" for non-finance roles.

## Decided for Milestone 1 (2026-12-02)
- D-008 currency approved (USD only for client-facing amounts); rounding deferred to FIN-0005.
- D-009 approved; D-018 CI change approved; D-019 operators may switch COD Pending <-> Available.
- `docs/finance/` committed through a docs-only PR to `develop`.

## Open before Milestone 1 can start
- Approval of this test list.
