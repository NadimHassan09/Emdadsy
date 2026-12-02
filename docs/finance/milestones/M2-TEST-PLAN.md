# Milestone 2: foundations (audit, missing values, currency, rounding, isolation)

Leaves: **FIN-0005** (one rounding rule), **FIN-0004** (USD only with the trader), **FIN-0006** (one
audit pattern for financial changes), **FIN-0009** (missing-value marker, notification, list, bulk
correction; D-009), **FIN-0211** (row-level security for new finance tables), and the rest of
**FIN-0003** (client billing responses from allow-lists).

Status: implemented locally 2026-12-02 under the working rule D-024 (no owner questions needed; the
delegated decisions are listed at the end and in DECISIONS.md D-025).

Rules as in Milestone 1: tests first, node ID in every test name, demo database only, PR to `develop`.

---

## FIN-0005 One rounding rule
**Change.** `backend/src/common/money/money.ts`: `roundMoney` (half-up, 2 decimals), `sumMoney` (sum of
rounded lines), `moneyString`, `moneyNumber`. The billing pricing helper and the COD export now call it
(the COD export used 4 decimals and binary maths).
**Tests.** `money.unit.spec.ts`: half-up edge cases (1.005 -> 1.01, -2.345 -> -2.35); total = sum of
rounded lines; billing and COD export use the shared rule (failed first on the COD export).

## FIN-0004 USD only with the trader
**Change.** `@IsTraderCurrency()` (`backend/src/common/money/usd-only.ts`) on the order currency of the
admin create/update order, client create order and outbound shipping details forms. Other currencies
are refused with a bilingual message; empty means USD. Carrier collection currency is unchanged.
**Tests.** `usd-only.unit.spec.ts`: SYP, EUR, SYP_NEW refused on all four forms; USD in any case or
empty accepted.

## FIN-0006 One audit pattern
**Change.** `recordFinanceAudit(tx, actor, ...)` (`backend/src/common/finance/finance-audit.ts`) writes
an `audit_logs` row inside the change's own transaction (who, when, why, before, after; action
`finance.*`). Manual corrections must carry a reason. Used by the COD status change (single, selected,
scan), the COD manual adjustment and the missing-value correction.
**Tests.** `finance-audit.unit.spec.ts` (row content, reason required, before/after required, system
actor); DB case: a COD status change and an adjustment each write one audit row with before/after.

## FIN-0009 Missing values
**Change.** Table `finance_missing_values` (marker per value, one open marker per value), helper
`flagMissingValue(tx, ...)` (marker + in-app notification to finance writers), registry of correctable
fields (`missing-value-fields.ts`), API `GET /finance/missing-values`, `GET .../fields`,
`POST .../bulk-correct` (all or nothing, value checked, reason required, audit per row). Admin page
**Finance > Needs attention** (`/finance/needs-attention`) with status, client and field filters, ticks
and a bulk correction bar. The list stays empty until later milestones flag their fields.
**Tests.** DB: flagged once and staff notified; bulk correction writes, resolves and audits; a field
without a registered correction is refused and nothing changes (also refused for viewers). Admin unit:
page and menu for finance writers only; selection and correction checks.

## FIN-0211 Row-level security for new finance tables
**Change.** The migration applies `apply_rls_policies`, ENABLE and FORCE to `finance_missing_values`;
all reads go through `withTenantRls`. `FINANCE_RLS_TABLES` lists every finance tenant table.
**Tests.** Unit: every `finance_*` table in the schema is listed and has the three migration lines.
DB: each listed table has ENABLE, FORCE and three policies; under a role without BYPASSRLS a client
principal sees only its company, a client without a company sees nothing, finance staff see all.

## FIN-0003 Client billing allow-lists (rest)
**Change.** `client-finance-allowlist.ts`: explicit field lists for invoice, cycle, invoice line, plan
and invoice breakdown; draft invoices are never shown (list, export, detail, breakdown, summary). The
client portal's Draft card is removed.
**Tests.** Unit: planted carrier cost, margin, notes, rate snapshot and charge ids never pass; drafts
not visible. DB: the client invoice list never shows a draft (even when asked) or internal fields.

---

## Delegated decisions (D-024)
1. A financial change and its audit row are saved together or not at all (not best effort).
2. Missing values: one shared table; a correction is written only for fields a milestone registers;
   other markers are listed as "not correctable yet".
3. The Needs attention page is for finance writers (super_admin, wh_manager, finance): the database's
   row-level security does not treat viewers as staff, and only writers correct values.
4. Plans keep their current operational audit until the plan milestone moves them to this pattern.
5. The old `client/finances` endpoints are left as they are; they are retired with the old systems.
6. Amounts in the COD export are shown with 2 decimals (they were shown with up to 4).

## Manual check (demo)
See the checklist in the Milestone 2 PR and PROGRESS-LOG.md.
